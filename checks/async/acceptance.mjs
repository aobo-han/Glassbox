// No app controls are selected by this runner. Exercise only Glassbox evidence links.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const exe=path.join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(exe)?exe:undefined)});
const out=fileURLToPath(new URL('../../reports/',import.meta.url));
const projects=process.argv.length>2?process.argv.slice(2):['mesh-task','mesh-pizza','mesh-notes','async-sport'];
async function run(slug){
  assert.match(slug,/^[a-z][a-z0-9-]{0,49}$/);
  const page=await browser.newPage({viewport:{width:1440,height:995}});
  const errors=[];
  page.on('pageerror',e=>errors.push(/public key is required.*emailjs/i.test(e.name+' '+e.message)?'mail-config':e.name));
  try{
    await page.addInitScript(()=>{
      window.traces=[];
      document.addEventListener('glassbox:explore',e=>window.latest=e.detail);
      document.addEventListener('glassbox:live',e=>{
        for(const s of e.detail.run.steps){
          if(!s.values?.请求序号)continue;
          traces.push({id:e.detail.run.id,seq:s.values.请求序号,kind:s.kind,file:s.file,line:s.line,
            service:s.values.服务,table:s.values.表,method:s.values.方法,path:s.values.路径});
        }
      });
    });
    await page.goto('http://127.0.0.1:'+(process.env.GLASSBOX_PORT||43191)+'/#live='+slug+'&explore=1');
    await page.waitForFunction(()=>document.querySelector('#retryBoot')||['done','error'].includes(window.latest?.phase),null,{timeout:480000});
    assert.equal(await page.locator('#retryBoot').count(),0,'startup failed');
    const data=await page.evaluate(()=>({
      phase:latest.phase,requests:latest.actions.flatMap(a=>a.requests).length,actions:latest.actions.filter(a=>!['page','replica'].includes(a.mode)).length,
      missing:latest.actions.flatMap(a=>a.requests).filter(q=>!Number.isInteger(q.status))
        .map(q=>[q.seq,q.method,q.status,q.services]),
      dependencies:latest.actions.filter(a=>a.issue?.type==='dependency').map(a=>a.issue.title),
      results:latest.resilience,traces:window.traces,requestsSeen:latest.actions.flatMap(a=>a.requests).map(q=>({seq:q.seq,hops:q.hops}))
    }));
    assert.equal(data.phase,'done');
    assert.equal(data.missing.length,0,'lost responses '+JSON.stringify(data.missing));
    assert(data.results?.length,'no resilience experiment');
    const panel=page.locator('#atlas .ba-resilience');
    await panel.waitFor({state:'visible',timeout:10000});
    const results=[];
    let links=0;
    for(const [i,item] of data.results.entries()){
      assert.equal(item.status,'verified',item.detail);
      assert.equal(item.rounds.length,2);
      assert.deepEqual(item.rounds[0],item.rounds[1]);
      const {runId,...result}=item;
      const seen=data.traces.filter(t=>t.id===runId&&t.seq===item.seq);
      const services=[...new Set(seen.filter(t=>t.kind==='receive'||t.kind==='consume').map(t=>t.service))];
      assert(services.length>=2,'not a service graph');
      if(item.kind==='event'){
        const topic=item.rounds[0].baseline.topic;
        assert(data.requestsSeen.some(q=>q.seq===item.seq&&q.hops.some(h=>h.topic===topic&&h.parent===item.service)),
          'missing publisher to subscriber edge');
      }
      const req=seen.find(t=>t.kind==='request'&&t.method==='POST');
      assert(req);
      const card=panel.locator('.ba-resilience-card').nth(i);
      assert(item.diagnosis&&item.sites.some(s=>item.diagnosis.includes(s.file.split('/').at(-1)+':'+s.line)));
      assert((await card.innerText()).includes(item.diagnosis));
      const button=card.locator('.ba-resilience-site');
      assert.equal(await button.count(),item.sites.length);
      for(const [j,site] of item.sites.entries()){
        if(!/补偿|反向/.test(site.role))assert(seen.some(s=>s.line===site.line&&s.file===site.file),'unobserved source site');
        await button.nth(j).click();
        await page.locator('#modal[open] #editor .target').waitFor({timeout:7000});
        assert.equal(await page.locator('#files').inputValue(),site.file);
        assert.equal(Number(await page.locator('#editor .target').getAttribute('data-line')),site.line);
        await page.keyboard.press('Escape');
        await page.locator('button[data-view=atlas]').first().click();
        links++;
      }
      results.push({...result,services,request:'POST '+req.path});
    }
    for(const el of await panel.locator('details').all()){
      if(!await el.evaluate(node=>node.open))await el.locator('summary').first().click();
    }
    const height=Math.ceil((await panel.boundingBox()).height)+860;
    await page.setViewportSize({width:1440,height});
    await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await panel.screenshot({path:path.join(out,'async-'+slug+'.png'),animations:'disabled'});
    await page.setViewportSize({width:412,height:900});
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'narrow layout overflow');
    if(errors.length){
      assert(errors.every(e=>e==='mail-config'),'unexpected browser error: '+errors.join(','));
      assert.equal(data.dependencies.filter(t=>t==='外部邮件依赖未就绪').length,errors.length);
    }
    const report={slug,links,actions:data.actions,requests:data.requests,dependencies:data.dependencies,results};
    await writeFile(path.join(out,'async-'+slug+'.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({slug,links,verified:results.map(r=>r.id)}));
  }catch(e){
    console.error(slug,e.message.slice(0,210));
    process.exitCode=1;
  }finally{
    await page.goto('about:blank').catch(()=>{});
    await page.close();
  }
}
try{for(const slug of projects)await run(slug)}finally{await browser.close()}
