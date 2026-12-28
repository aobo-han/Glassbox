// No selectors for application controls. The only clicks follow evidence links
// after exploration has finished. Holdout-specific assertions are offline.
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {verifyCycles,saveCycles} from '../cycles/browser.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=path.join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
const out=fileURLToPath(new URL('../../reports/',import.meta.url));
const args=process.argv.slice(2),multi=args[0]==='--cycles';
if(multi)args.shift();
const projects=args.length?args:['rule-smartedu','causal-med-hospital','causal-task-mgmt',multi?'cycle-inventory':'rule-budget','rule-dining'];
async function check(slug){
  assert.match(slug,/^[a-z][a-z0-9-]{0,49}$/);
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const result={slug,passed:false};
  try{
    await page.addInitScript(()=>{
      window.original=[];
      document.addEventListener('glassbox:explore',e=>window.last=e.detail);
      document.addEventListener('glassbox:live',e=>{
        const {id,steps}=e.detail.run;
        for(const step of steps)if(step.kind==='request'&&step.place==='浏览器')
          window.original.push({id,seq:step.values.请求序号,method:step.values.方法,path:step.values.路径});
      });
    });

    const errors=[];
    page.on('pageerror',e=>errors.push(e.name));
    await page.goto('http://127.0.0.1:'+(process.env.GLASSBOX_PORT||43191)+'/#live='+slug+'&explore=1');
    await page.waitForFunction(()=>document.querySelector('#retryBoot')||['done','error'].includes(window.last?.phase),null,{timeout:360000});
    assert.equal(await page.locator('#retryBoot').count(),0,'startup failed');
    const {phase,events,interactions,requests,experiments,original,strategy,missing}=await page.evaluate(()=>({
      phase:last.phase,events:last.actions.length,interactions:last.actions.filter(a=>!['page','replica'].includes(a.mode)).length,
      missing:last.actions.flatMap(a=>a.requests).filter(q=>!Number.isInteger(q.status)).length,
      requests:last.actions.flatMap(a=>a.requests).length,experiments:last.experiments,original,strategy:last.reasoning?.strategy
    }));
    Object.assign(result,{events,interactions,requests,strategy});
    assert.equal(phase,'done');assert.equal(missing,0,'lost HTTP responses');
    if(multi){
      assert(['workflow','inference'].includes(strategy),'unknown browser strategy');
      const record=await verifyCycles(page,out,result,original);
      assert.deepEqual(errors,[]);
      result.passed=true;
      result.cycles=record.findings.map(c=>[c.id,c.status]);
      await saveCycles(out,record);
      return;
    }
    assert.equal(strategy,'inference');
    assert(experiments?.length,'no experiments proposed');
    result.experiments=experiments.map(e=>{
      const {sourceRunId,targetRunId,sourceLabel,targetLabel,...data}=e;
      function trace(id,seq){
        const r=original.find(q=>q.id===id&&q.seq===seq);
        assert(r,'experiment missing original UI request');
        return r.method+' '+r.path;
      }
      return {...data,source:trace(sourceRunId,e.sourceSeq),target:trace(targetRunId,e.targetSeq)};
    });
    const panel=page.locator('#atlas .ba-experiments');
    await panel.waitFor({state:'visible',timeout:10000});
    assert.equal(await panel.locator('.ba-experiment').count(),experiments.length);
    await panel.screenshot({path:path.join(out,'causes-'+slug+'.png')});
    const first=panel.locator('.ba-experiment').first();
    await first.locator('summary').click();
    assert(await first.locator('.ba-exp-effect').count()>=2,'missing independent replay evidence');
    for(const i of [0,1]){
      await first.locator('.ba-cause-link').nth(i).click();
      await page.locator('#liveRail').waitFor({state:'visible',timeout:8000});
      const seq=Number(await page.locator('#liveRail').getAttribute('data-seq'));
      assert.equal(seq,i?experiments[0].targetSeq:experiments[0].sourceSeq,'wrong request selected');
      await page.locator('button[data-view=atlas]').first().click();
    }
    result.evidenceLinks=2;
    for(const e of experiments){
      assert.equal(e.rounds.length,2,e.id+' '+e.detail);
      assert.deepEqual(e.rounds[0],e.rounds[1]);
      assert(['supported','unchanged','anomaly'].includes(e.status));
      assert(e.rounds.every(r=>r.baseline.performed>=200&&r.baseline.performed<300));
      if(e.variant==='omit')assert(e.rounds.every(r=>r.variant.performed===null));
      if(e.variant==='value')assert(original.some(q=>q.seq===e.sampleSeq));
    }
    assert.deepEqual(errors,[]);
    result.passed=true;
  }catch(e){
    result.error=e.message.slice(0,200);
    process.exitCode=1;
  }finally{
    await page.goto('about:blank').catch(()=>{});
    await page.close();
    if(!multi)await fs.writeFile(path.join(out,'causes-'+slug+'.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({slug,passed:result.passed,cycles:result.cycles,experiments:result.experiments?.map(e=>[e.id,e.status]),error:result.error}));
  }
}
try{for(const slug of projects)await check(slug)}finally{await browser.close()}
