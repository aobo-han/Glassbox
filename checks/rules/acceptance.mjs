// Capture the autonomous explorer in an already running studio.
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=path.join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const slugs=process.argv.slice(2).length?process.argv.slice(2):['rule-smartedu','rule-budget','rule-dining'];
if(slugs.some(s=>!/^[a-z][a-z0-9-]{0,49}$/.test(s)))throw Error('Invalid project slug.');
const safe=v=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').replace(/\b\S+@\S+\b/g,'[email]')
  .replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g,'$1[redacted]@').replace(/[A-Za-z0-9_-]{28,}/g,'[redacted]').slice(0,220);
const route=v=>safe(String(v??'').split('?')[0].replace(/\/\d+(?=\/|$)/g,'/:id'));
const out=path.join(root,'reports');
await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
try {
  for(const slug of slugs){
    const report={slug,passed:false,metrics:{},actions:[],reasoning:null,errors:[]};
    const check=(ok,msg)=>{if(!ok)report.errors.push(msg);};
    const page=await browser.newPage({viewport:{width:1440,height:960}});
    try {
      await page.addInitScript(()=>{
        window.__rulesAcceptance={states:[],runs:[]};
        document.addEventListener('glassbox:explore',e=>window.__rulesAcceptance.states[0]=structuredClone(e.detail));
        document.addEventListener('glassbox:live',e=>{
          const {id,steps,events}=e.detail.run;
          window.__rulesAcceptance.runs.push({run:{id,steps:(events||steps).filter(s=>s.place&&['request','response','dom','snapshot','write','query'].includes(s.kind))}});
        });
      });
      await page.goto('http://127.0.0.1:'+(process.env.GLASSBOX_PORT||43191)+'/#live='+slug+'&explore=1');
      await page.waitForFunction(()=>document.querySelector('#retryBoot')||['done','error'].includes(window.__rulesAcceptance?.states.at(-1)?.phase),null,{timeout:300000});
      if(await page.locator('#retryBoot').count())throw Error('Studio startup failed.');
      const {state,runs}=await page.evaluate(()=>({state:window.__rulesAcceptance.states.at(-1),runs:window.__rulesAcceptance.runs}));
      check(state?.phase==='done','Exploration did not finish.');
      report.stopReason=safe(state?.message);
      const actions=state?.actions||[];
      const live=new Map(runs.filter(x=>x.run?.id).map(x=>[x.run.id,x.run]));
      const numbers=new Map([...live.keys()].map((id,i)=>[id,i+1]));
      const ref=id=>numbers.get(id)||null;
      let requests=0,dbOperations=0,readbacks=0,changedTables=0;
      for(const a of actions){
        if(a.runId)check(live.has(a.runId),'Action has no live capture.');
        const rows=live.get(a.runId)?.events||live.get(a.runId)?.steps||[];
        const qs=(a.requests||[]).map(q=>{
          const steps=rows.filter(s=>s.values?.请求序号===q.seq);
          const ops=steps.filter(s=>s.place==='数据库'&&['query','write'].includes(s.kind));
          const samples=steps.filter(s=>s.kind==='snapshot'&&Object.hasOwn(s.values||{},'之前')&&Object.hasOwn(s.values||{},'之后'));
          const counts=samples.map(s=>({table:safe(s.values.表),before:safe(s.values.之前),after:safe(s.values.之后),links:s.values.外键关联}));
          requests++;dbOperations+=ops.length;readbacks+=counts.length;changedTables+=counts.filter(s=>s.before!==s.after).length;
          return {method:safe(q.method),path:route(q.path),status:q.status,seq:q.seq,sent:q.sent,echoed:q.echoed,dbOperations:ops.length,readbacks:counts};
        });
        const dom=rows.find(s=>s.kind==='dom')?.values;
        report.actions.push({run:ref(a.runId),label:safe(a.label),mode:safe(a.mode),role:safe(a.role),pageChanged:!!a.pageChanged,
          applied:dom?.已设置探测值,invalid:dom?.目标字段无效,requests:qs,issue:a.issue&&{title:safe(a.issue.title),verified:a.issue.verified}});
      }
      const reasoning=state?.reasoning;
      check(!!reasoning,'Missing reasoning state.');
      if(reasoning){
        check(reasoning.strategy==='inference','Predefined workflow used.');
        check(reasoning.tables>0&&changedTables>0&&readbacks>0,'Missing schema or actual mutation.');
        check(reasoning.rules.some(r=>['observed','blocked','violation'].includes(r.status)&&r.runIds.length>=3&&r.kind!=='access'),'Missing measured multi-step rule.');
        report.reasoning={tables:reasoning.tables,strategy:reasoning.strategy,truncated:!!reasoning.truncated,
          roles:(reasoning.roles||[]).map(r=>({name:safe(r.name),origin:safe(r.origin),file:safe(r.file),line:r.line,observed:!!r.observed,run:ref(r.runId)})),
          rules:(reasoning.rules||[]).map(r=>{
            const ids=[...new Set(r.runIds||[])];
            if(['observed','blocked','violation'].includes(r.status))check(ids.length>0&&ids.every(id=>live.has(id)),'Rule lacks live evidence: '+safe(r.id));
            if(['blocked','violation'].includes(r.status))check(ids.length>=3&&ids.every(id=>live.has(id)),'Rule lacks independent control and two verifications: '+safe(r.id));
            if(['blocked','violation'].includes(r.status)){
              const [base,...probes]=ids.map(id=>report.actions.find(a=>a.run===ref(id)));
              const normal=base?.requests.find(q=>q.sent&&q.status>=200&&q.status<300&&q.readbacks.some(d=>Number(d.after)>Number(d.before)));
              check(!!normal&&probes.length===2&&probes.every(p=>p?.role===base.role&&p.applied&&(
                r.status==='blocked'&&p.invalid&&!p.requests.length||
                p.requests.some(q=>q.sent&&q.path===normal.path&&q.method===normal.method&&
                  (r.status==='blocked'?[400,409,422].includes(q.status):p.invalid&&q.echoed&&q.status>=200&&q.status<300&&
                    q.readbacks.some(d=>Number(d.after)>Number(d.before)))))),'Missing independent boundary evidence: '+r.id);
            }
            return {id:safe(r.id),table:safe(r.table),field:safe(r.field),kind:safe(r.kind),description:safe(r.description),origin:safe(r.origin),file:safe(r.file),line:r.line,status:r.status,detail:safe(r.detail),runs:ids.map(ref)};
          })};
      }
      report.metrics={actions:actions.length,liveRuns:live.size,requests,dbOperations,readbacks,changedTables,rules:reasoning?.rules?.length||0};
      const atlas=page.locator('#atlas');
      await atlas.waitFor({state:'visible',timeout:15000});
      const ruleArea=atlas.locator('.ba-rules');
      await ruleArea.screenshot({path:path.join(out,'rules-'+slug+'.png')});
      const evidence=ruleArea.locator('.ba-rule-links button').first();
      await evidence.click();
      await page.locator('#live').waitFor({state:'visible',timeout:6000});
      check(await page.locator('#liveRail').isVisible(),'Evidence link did not open replay.');
      report.metrics.evidenceJump=await page.locator('#liveRail').isVisible();
    }catch(e){report.errors.push(safe(e.message));}
    finally {
      await page.goto('about:blank').catch(()=>{});
      await page.close();
      report.passed=report.errors.length===0;
      await fs.writeFile(path.join(out,'rules-'+slug+'.json'),JSON.stringify(report,null,2)+'\n');
      console.log(JSON.stringify({slug,passed:report.passed,...report.metrics,errors:report.errors}));
      if(!report.passed)process.exitCode=1;
    }
  }
}finally{await browser.close();}
