// Use actual screen coordinates: querying a node inside the test frame tells
// us where a user would click, never which code the picker should return.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {requestContext} from '../../studio/investigation.js';
import {investigation} from '../../core/investigation.mjs';
import {verifyPlaceIdentity} from './identity.mjs';
import {verifyCalculation} from './calculation.mjs';
import {verifyVerdict} from './verdict.mjs';
import {verifyConditional} from './conditional.mjs';
import {verifySourceTrials} from './source-trials.mjs';
import {verifySourceValues} from './source-values.mjs';
import {verifySourceSelf} from './source-self.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const root=fileURLToPath(new URL('../../',import.meta.url));
const fixture=join(root,'checks','pick','fixture');
const reservation=createServer().listen(0,'127.0.0.1');
await once(reservation,'listening');
const {port}=reservation.address();
await new Promise(resolve=>reservation.close(resolve));
assert.notEqual(port,43191);
const origin='http://127.0.0.1:'+port;
const service=spawn(process.execPath,['--disable-warning=ExperimentalWarning','server.mjs'],{
  cwd:root,env:{...process.env,GLASSBOX_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','inherit']
});
let browser;
try{
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('工作台启动超时')),12000);
    service.once('error',reject);
    service.once('exit',code=>{clearTimeout(timer);reject(Error('工作台提前退出：'+code))});
    service.stdout.on('data',chunk=>{if(chunk.toString().includes(origin)){clearTimeout(timer);resolve()}});
  });
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
  const page=await browser.newPage({viewport:{width:1420,height:960}});
  page.setDefaultTimeout(6000);
  const errors=[];
  await page.route('**/*',route=>{
    const r=route.request();
    if(r.method()==='GET'&&new URL(r.url()).origin===origin)return route.continue();
    errors.push(r.method()+' '+r.url());
    return route.abort();
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});
  const ui=q=>page.locator(q);
  const work=q=>page.frameLocator('#projectArea iframe').locator(q);
  const overlay=ui('#pickOverlay'),trigger=ui('#pickChange');
  const runId=()=>ui('#runs').inputValue();
  const selected=()=>ui('#path [aria-pressed=true]').getAttribute('data-step');

  async function act(selector){
    const prev=await runId();
    await work(selector).click();
    await page.waitForFunction(id=>document.querySelector('#runs').value!==id,prev);
    return runId();
  }
  async function pick(selector){
    await work(selector).scrollIntoViewIfNeeded();
    await trigger.click();
    await overlay.waitFor();
    const target=await work(selector).boundingBox();
    assert(target&&target.width&&target.height,selector);
    const x=target.x+target.width/2,y=target.y+target.height/2;
    assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.id,{x,y}),'pickOverlay');
    await page.mouse.click(x,y);
    await overlay.waitFor({state:'detached'});
  }
  async function atLine(file,part,dir=fixture){
    const lines=readFileSync(join(dir,file),'utf8').split(/\r?\n/);
    const expected=lines.findIndex(s=>s.includes(part));
    assert(expected>=0&&expected===lines.findLastIndex(s=>s.includes(part)),'ambiguous test position: '+part);
    assert((await ui('#inspect .codelabel').innerText()).includes(file),file);
    assert.equal(await ui('#inspect .target').getAttribute('data-line'),String(expected+1),part);
    assert.equal(await ui('#inspect .target code').textContent(),lines[expected]);
    const index=await selected();
    assert((await ui('#topic').innerText()).includes('第 '+(Number(index)+1)+' 步'));
    return index;
  }

  await page.goto(origin);
  await ui('#path .node').first().waitFor();
  await ui('#dir').setInputFiles(fixture);
  await ui('#name').filter({hasText:'剧场寄存处'}).waitFor();
  await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
  const first=await act('#settle');
  assert.deepEqual(await work('.bins button').allTextContents(),Array(4).fill('已领取'));
  assert.equal(await work('#count').innerText(),'3');
  console.log('PASS 多模块项目导入，延迟写入已完成');
  await trigger.click();
  await overlay.waitFor();
  await page.keyboard.press('Escape');
  await overlay.waitFor({state:'detached'});
  assert.equal(await trigger.getAttribute('aria-pressed'),'false');
  await pick('#bag');
  const bag=await atLine('bags.js',"querySelector('#bag')");
  await pick('#coat');
  assert.notEqual(await atLine('shelves.js',"querySelector('#coat')"),bag);
  await pick('#case');
  const latest=await atLine('shelves.js',"box.textContent='已领取'");
  const hits=ui('[data-pick-index]');
  assert.equal(await hits.count(),2);
  assert.equal(await hits.last().getAttribute('data-pick-index'),latest);
  await hits.first().click();
  assert.notEqual(await atLine('shelves.js',"box.textContent='核对中'"),latest);
  assert.equal(await work('#case').innerText(),'已领取');
  await pick('#badge');
  await atLine('desk.js',"q('#rack').className");
  assert.match(await ui('#inspect').innerText(),/外层/);
  await pick('#count');
  await atLine('desk.js',"q('#count').textContent");
  assert.doesNotMatch(await ui('#inspect').innerText(),/外层/);
  await pick('#sample');
  assert.match(await ui('#toast').innerText(),/未记录|没有|未找到|未观察/);
  assert.equal(await runId(),first);
  assert.equal(await work('#opens').innerText(),'0');
  console.log('PASS 同字不同元素、先后两次写入、父级命中、子级优先、未更新、Esc、无点击穿透');
  const next=await act('#next');
  await pick('#coat');
  assert.match(await ui('#toast').innerText(),/未记录|没有|未找到|未观察/);
  await pick('#bag');
  await atLine('desk.js',"q('#bag').textContent");
  await ui('#runs').selectOption(first);
  assert.equal(await trigger.isEnabled(),false);
  assert.match(await trigger.getAttribute('title'),/最新|当前现场|旧记录/);
  assert.equal(await runId(),first);
  assert.equal(await work('#bag').innerText(),'新寄存');
  assert.equal(await work('#opens').innerText(),'0');
  await ui('#runs').selectOption(next);
  await trigger.click();
  await page.keyboard.press('Enter');
  await overlay.waitFor({state:'detached'});
  assert.match(await ui('.pick-evidence').innerText(),/这次记录的页面变化/);
  await pick('#bag');
  await atLine('desk.js',"q('#bag').textContent");
  console.log('PASS 旧记录不串，重新选择最新操作仍可点选');

  await ui('#project').click();
  await ui('[data-project="reading"]').click();
  await work('output').filter({hasText:'0 /'}).waitFor();
  await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
  const read=await act('button');
  await pick('output');
  await atLine('main.js','message.textContent = total',join(root,'studio','reading'));
  assert.match(await work('output').innerText(),/24 \/ 192/);
  await ui('[data-view=lab]').click();
  await ui('#change').selectOption('write-0');
  await ui('[data-predict=change]').click();
  await ui('#test').click();
  await ui('.result .verdict').waitFor();
  assert.equal(await ui('.result .verdict').innerText(),'支持');
  assert.deepEqual(await ui('.paired strong').allInnerTexts(),['「24」','未保存']);
  await ui('[data-view=live]').click();
  assert.equal(await runId(),read);
  assert.match(await work('output').innerText(),/24 \/ 192/);
  await pick('output');
  await atLine('main.js','message.textContent = total',join(root,'studio','reading'));
  assert.deepEqual(errors,[]);
  console.log('PASS 拾页进度点回源码；跳过写入 24 → 未保存，原现场可再点选；未发送模型或业务请求');

  // Start a new copy: the previous check recorded 24 pages on the default
  // book. A reload of that copy would keep those pages.
  async function openedAfter(id){
    await page.waitForFunction(prev=>{
      const runs=document.querySelector('#runs');
      return runs.value&&runs.value!==prev&&runs.selectedOptions[0]?.textContent.includes('打开网页');
    },id);
    assert.equal(await work('#book').inputValue(),'tide');
    return work('output').innerText();
  }
  async function selectLetter(){
    const prev=await runId();
    await work('#book').selectOption('letter');
    await page.waitForFunction(id=>document.querySelector('#runs').value!==id,prev);
    assert.equal(await work('#book').inputValue(),'letter');
    return work('output').innerText();
  }
  await ui('#project').click();
  await ui('[data-project="reading"]').click();
  const defaultBook=await openedAfter(read);
  assert.match(defaultBook,/^0 \/ 192/);
  assert.match(await selectLetter(),/^0 \/ 160/);
  assert.equal(await work('#pages').inputValue(),'24');
  await act('button');
  const onceRead=await work('output').innerText();
  assert.match(onceRead,/^24 \/ 160/);
  const twice=await act('button'),twiceRead=await work('output').innerText();
  assert.match(twiceRead,/^48 \/ 160/);
  await pick('output');
  const index=await atLine('main.js','message.textContent = total',join(root,'studio','reading'));
  await ui('.pick-evidence [data-test-text]').click();
  assert.equal(await ui('#option').inputValue(),'write-0:now:'+index);
  const metric=await ui('#option option[value*=":select"]').filter({hasText:'旷野来信'}).getAttribute('value');
  const results=ui('#results .result');
  async function verifyLetter(verdict){
    const latest=results.first();
    assert.equal(await latest.locator('.verdict').innerText(),verdict);
    assert.match(await latest.locator(':scope > summary').innerText(),/旷野来信/);
    assert.deepEqual(await latest.locator('.paired strong').allInnerTexts(),[twiceRead,onceRead]);
    const row=name=>latest.locator('tbody tr').filter({hasText:name});
    async function values(name,before,after){
      const cells=await row(name).locator('td').allInnerTexts();
      assert.deepEqual(cells.map(s=>s.split('\n')[0]),[name,before,after]);
    }
    await values('当场的文字',twiceRead,twiceRead);
    await values('重开时首个读取的键','「tide」：无记录','「tide」：无记录');
    await values('重开后的文字',defaultBook,defaultBook);
    await values('再选时首个读取的键','「letter」：48','「letter」：24');
    await values('再选后的文字',twiceRead,onceRead);
    for(const when of ['重开','再选']){
      assert.equal(await row(when+'时首个读取的键').locator('[data-file="lib/storage.js"]').count(),2);
    }
  }
  async function tryLetter(prediction,verdict){
    await ui('#option').selectOption(metric);
    const count=await results.count();
    await ui('#lab [data-predict="'+prediction+'"]').click();
    await ui('#test').click();
    await results.nth(count).waitFor({state:'attached'});
    await verifyLetter(verdict);
  }
  await tryLetter('same','冲突');
  await ui('#save').click();
  await ui('#toast').filter({hasText:'已保存在本机'}).waitFor();
  await ui('[data-view=live]').click();
  assert.equal(await runId(),twice);
  assert.equal(await work('#book').inputValue(),'letter');
  assert.equal(await work('output').innerText(),twiceRead);
  await ui('#refresh').click();
  assert.equal(await openedAfter(twice),defaultBook);
  assert.equal(await selectLetter(),twiceRead);

  await page.reload();
  await ui('#path [aria-pressed=true]').waitFor();
  await ui('[data-view=history]').click();
  await ui('#history [data-load]').filter({hasText:'拾页'}).click();
  await page.waitForFunction(id=>document.querySelector('#runs').value===id,twice);
  await ui('[data-view=lab]').click();
  assert.equal(await results.count(),1);
  await verifyLetter('冲突');
  // The inquiry should retrieve the selected follow-up, not the visually
  // identical immediate outputs. Exercise the offline tool, never a model.
  const snapshot=await page.evaluate(async id=>
    (await (await import('/studio/records.js')).list()).find(s=>s.id===id),twice);
  const {project,run,focus}=snapshot;
  const inquiry=investigation(requestContext(project,run,focus,'再选时的数字是从哪儿来的？',run.results[0],[run]));
  inquiry.execute([{tool:'result',arg:''}],1);
  const proof=inquiry.packet.result;
  for(const [trace,value,output] of [[proof.baseline,'48',twiceRead],[proof.variant,'24',onceRead]]){
    assert(trace.some(s=>s.values.键名==='letter'&&s.values.读到===value));
    assert(trace.some(s=>s.values.之后===output));
    assert(trace.every(s=>s.title.includes('重开再选后')));
  }
  await results.locator('tbody tr').filter({hasText:'再选时首个读取的键'}).locator('button').last().click();
  assert.match(await ui('#editor .target code').textContent(),/localStorage\.getItem\(id\)/);
  const listing=ui('#sourceTrials');
  assert.equal(await listing.locator('article').count(),1);
  await listing.locator('[data-open-trial]').click();
  const back=results.locator('tbody tr').filter({hasText:'再选时首个读取的键'}).locator('td').last();
  assert.match(await back.innerText(),/24/);
  await back.locator('.trial-origin').click();
  await listing.locator('[data-reveal-trial]').filter({hasText:/重开再选后 · 基准 · 第 .*letter.*48/}).click();
  const originalRead=results.locator('.pathdiff[open] .trial-origin');
  assert.match(await originalRead.innerText(),/letter.*48/);
  await originalRead.click();
  await listing.locator('[data-reveal-trial]').filter({hasText:/重开后 · 改动 · 第 .*tide/}).click();
  assert.match(await originalRead.innerText(),/tide/);
  assert(await originalRead.isVisible(),'同值读取不能被“只看差异”遮住');
  await tryLetter('change','支持');
  assert.deepEqual(await results.locator('.verdict').allInnerTexts(),['支持','冲突']);
  await results.first().locator('[data-check-decision]').click();
  await ui('#otherPrediction').click();
  await ui('#decisionReview').waitFor({state:'hidden'});
  assert(await results.last().evaluate(el=>el.open));
  assert.equal(await results.last().locator('.verdict').innerText(),'冲突');
  assert.deepEqual(errors,[]);
  console.log('PASS 拾页第二本：当场都 48，重开都 0，再选见 48 / 24；原现场刷新、保存重开与复验');

  // Both submissions display 192. Only the second writes the same text
  // again. Test either side of the point where the cap stops masking +1.
  await ui('[data-view=live]').click();
  await ui('#project').click();
  await ui('[data-project="reading"]').click();
  assert.equal(await openedAfter(twice),defaultBook);
  async function recordPages(n){
    const prev=await runId();
    await work('#pages').fill(String(n));
    await page.waitForFunction(id=>document.querySelector('#runs').value!==id,prev);
    return act('button');
  }
  await recordPages(192);
  const full=await work('output').innerText();
  assert.match(full,/^192 \/ 192 页 · 已读完$/);
  const capped=await recordPages(1);
  assert.equal(await work('output').innerText(),full);
  // Save the action before asking anything about its output.
  await ui('#save').click();
  await ui('#toast').filter({hasText:'已保存在本机'}).waitFor();
  await pick('output');
  await atLine('main.js','message.textContent = total',join(root,'studio','reading'));
  assert.equal(await ui('#inspect h1').innerText(),'写入相同文字');
  assert.equal(await runId(),capped);
  await ui('.pick-evidence [data-test-text]').click();
  const readOption=await ui('#change option[value^="read-"]').getAttribute('value');
  await ui('#change').selectOption(readOption);
  const input=ui('#readValue'),predictChange=ui('#lab [data-predict=change]');
  assert(await predictChange.isDisabled());
  await input.fill('190');
  await predictChange.click();
  assert.equal(await ui('#test').isEnabled(),true);
  await input.fill('191');
  assert.equal(await predictChange.getAttribute('aria-pressed'),'false');
  assert(await ui('#test').isDisabled());
  for(const invalid of ['192','']){
    await input.fill(invalid);
    assert.equal(await ui('#test').isDisabled(),true);
  }
  assert.equal(await results.count(),0);
  async function tryRead(n,expected,verdict){
    const count=await results.count();
    await input.fill(String(n));
    await predictChange.click();
    await ui('#test').click();
    await results.nth(count).waitFor({state:'attached'});
    const latest=results.first();
    assert.equal(await latest.locator('.verdict').innerText(),verdict);
    assert.deepEqual(await latest.locator('.paired strong').allInnerTexts(),[full,expected]);
  }
  await tryRead(190,'191 / 192 页 · 还剩 1 页','支持');
  const boundary=results.first().locator('table tr').filter({hasText:'main.js:20'});
  assert.match(await boundary.first().innerText(),/193/);
  assert.match(await boundary.first().innerText(),/191/);
  await boundary.locator('button').filter({hasText:'main.js:20'}).first().click();
  assert.match(await ui('#editor .target code').textContent(),/Math\.min\(book\.pages, read\(id\) \+ increment\)/);
  await ui('#dismiss').click();
  await tryRead(191,full,'冲突');
  assert.deepEqual(await results.locator('.verdict').allInnerTexts(),['冲突','支持']);
  // A different prediction is a local calculation over the same pair of
  // measurements. The earlier read of 190 is a different intervention.
  const requests=[],frames=[];
  const onRequest=req=>requests.push(req.method()+' '+req.url());
  const onFrame=frame=>frames.push(frame);
  page.on('request',onRequest);
  page.on('frameattached',onFrame);
  await results.first().locator('[data-check-decision]').click();
  const review=ui('#decisionReview');
  await review.waitFor();
  assert.match(await review.innerText(),/原判定/);
  assert.match(await review.innerText(),/冲突/);
  const source=readFileSync(join(root,'studio','records.js'),'utf8');
  const decisionLine=source.split(/\r?\n/).find(line=>line.includes('const matches=')).trim();
  const reviewText=await review.textContent();
  assert(reviewText.includes('studio/records.js'));
  assert(reviewText.includes(decisionLine),decisionLine);
  assert.equal(await ui('#otherPrediction').count(),0);
  await ui('#reversePrediction').click();
  assert.match(await ui('#alternativeVerdict').innerText(),/支持/);
  await ui('#dismiss').click();
  page.off('request',onRequest);
  page.off('frameattached',onFrame);
  assert.deepEqual(requests,[]);
  assert.equal(frames.length,0);
  assert.deepEqual(await results.locator('.verdict').allInnerTexts(),['冲突','支持']);
  assert.deepEqual(await results.first().locator('.paired strong').allInnerTexts(),[full,full]);
  console.log('PASS 重算判定：只反转预测，冲突变支持；未混用另一读值，未重跑作品或修改原结果');
  await ui('[data-view=live]').click();
  assert.equal(await runId(),capped);
  assert.equal(await work('#pages').inputValue(),'1');
  assert.equal(await work('output').innerText(),full);
  await ui('#refresh').click();
  assert.equal(await openedAfter(capped),full);
  assert.deepEqual(errors,[]);
  console.log('PASS 拾页同值写入：只改读取值为 190 / 191，显示 191 / 192；可查计算源码，真实进度未改');

  // Equal final text does not imply equal work. Inspect prior submissions
  // from the freshly opened page without navigating to or replaying them.
  const reopened=await runId(),draft='这次打开也写回了进度吗？';
  await ui('#question').fill(draft);
  await pick('output');
  await ui('#whereElse').click();
  const history=ui('#placeHistory'),rows=history.locator('tbody tr:visible');
  const unfiltered=await rows.count();
  await history.locator('input[type=checkbox]').check();
  assert(await rows.count()<unfiltered);
  assert((await rows.allInnerTexts()).every(text=>text.includes(full)));
  assert.match(await rows.filter({hasText:'当前'}).innerText(),/打开网页[\s\S]*未记录到/);
  assert.equal(await rows.filter({hasText:'未保存 → 192'}).count(),1);
  const savedAgain=rows.filter({hasText:'192 → 192'});
  assert.equal(await savedAgain.count(),1);
  await savedAgain.locator('[data-evidence]').filter({hasText:'192 → 192'}).click();
  const proofPanel=history.locator('#placeProof');
  assert.match(await proofPanel.locator('.codelabel').innerText(),/lib\/storage\.js/);
  assert.equal(await proofPanel.locator('.target').getAttribute('data-line'),'5');
  assert.match(await proofPanel.locator('.target code').textContent(),/localStorage\.setItem\(id,/);
  await ui('#dismiss').click();
  assert.equal(await runId(),reopened);
  assert.equal(await work('output').innerText(),full);
  assert.equal(await ui('#question').inputValue(),draft);

  // Giving both actions the same read result isolates the difference
  // between opening the book and submitting one additional page.
  await ui('.pick-evidence [data-test-text]').click();
  await ui('#change').selectOption(await ui('#change option[value^="read-"]').getAttribute('value'));
  assert.equal(await results.count(),0);
  await tryRead(190,'190 / 192 页 · 还剩 2 页','支持');
  const linked=results.first().locator('[data-linked-read]');
  await linked.locator('summary').first().click();
  const submission=linked.locator('tbody tr').filter({hasText:'提交'});
  assert.equal(await submission.count(),1);
  assert.match(await submission.locator('td').last().innerText(),/^191 \/ 192 页 · 还剩 1 页/);
  assert.equal(await linked.locator('[data-try-other]').count(),1);
  page.on('frameattached',onFrame);
  await linked.locator('[data-try-other]').click();
  assert.equal(await runId(),capped);
  assert.equal(await ui('#question').inputValue(),'');
  assert.equal(await input.inputValue(),'190');
  assert.equal(await ui('#lab [data-predict][aria-pressed=true]').count(),0);
  assert.equal(await ui('#test').isDisabled(),true);
  assert.deepEqual(await results.locator('.verdict').allInnerTexts(),['冲突','支持']);
  await ui('#runs').selectOption(reopened);
  assert.equal(await results.count(),1);
  assert.deepEqual(await results.first().locator('.paired strong').allInnerTexts(),[full,'190 / 192 页 · 还剩 2 页']);
  assert.equal(await ui('#question').inputValue(),draft);
  page.off('frameattached',onFrame);
  assert.equal(frames.length,0);
  assert.deepEqual(errors,[]);
  console.log('PASS 拾页同位置三种写入证据；同读值下打开显示 190、提交显示 191；跨操作保留草稿与结果，不自动运行');

  await page.reload();
  await ui('#path [aria-pressed=true]').waitFor();
  await ui('[data-view=history]').click();
  await ui('#history [data-load]').filter({hasText:'拾页'}).filter({hasText:'0 次实验'}).click();
  await page.waitForFunction(id=>document.querySelector('#runs').value===id,capped);
  await work('output').filter({hasText:'0 /'}).waitFor();
  assert.equal(await trigger.isDisabled(),true);
  await ui('#path [title="写入相同文字"]').click();
  const fromRecord=ui('#inspect [data-test-text]');
  assert.match(await fromRecord.innerText(),/记录/);
  await fromRecord.click();
  assert.equal(await results.count(),0);
  await tryRead(190,'191 / 192 页 · 还剩 1 页','支持');
  await tryRead(191,full,'冲突');
  await ui('#save').click();
  await page.waitForFunction(async id=>(await (await import('/studio/records.js')).list())
    .find(s=>s.id===id)?.run.results.length===2,capped);
  const kept=await page.evaluate(async id=>(await (await import('/studio/records.js')).list())
    .find(s=>s.id===id),capped);
  for(const measurement of [...kept.run.results,null]){
    const ask=investigation(requestContext(kept.project,kept.run,kept.focus,'读到什么？',measurement,[kept.run]));
    ask.execute([{tool:'options',arg:''},{tool:'result',arg:''}],2);
    assert(!ask.packet.options.some(o=>o.label.includes('读到的')));
    if(!measurement)continue;
    const checked=ask.packet.result;
    assert(checked.label.endsWith(' 为 '+measurement.readValue));
    assert(ask.refs.get('R').text.includes(checked.label));
    assert.equal(checked.rows[0].after,measurement.readValue);
    assert.equal(checked.after,measurement.after);
    assert.equal(checked.verdict,measurement.verdict);
  }
  await ui('[data-view=live]').click();
  assert.equal(await work('output').innerText(),defaultBook);
  assert.equal(await runId(),capped);
  assert.deepEqual(errors,[]);
  console.log('PASS 保存时没做过实验：重开现场为 0，旧操作得出 192 / 191，现场仍为 0');
  await verifyPlaceIdentity(browser,origin);
  await verifyCalculation(browser,origin);
  await verifyVerdict(browser,origin);
  await verifyConditional(browser,origin);
  await verifySourceTrials(browser,origin);
  await verifySourceValues(browser,origin);
  await verifySourceSelf(browser,origin);
}finally{
  try{await browser?.close()}finally{
    if(service.exitCode===null&&service.signalCode===null){
      const stopped=once(service,'exit');
      if(service.kill())await stopped;
    }
  }
}
