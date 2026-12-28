import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Same record, button and observed writes. Only the first click leaves a live
// form. Read the embedded page independently before looking at either report.
export async function verifyContexts(browser,origin){
  const page=await browser.newPage({viewport:{width:1420,height:960}});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    errors.push(req.method()+' '+req.url());
    return route.abort();
  });
  const ui=q=>page.locator(q),click=q=>ui(q).click();
  const frame=page.frameLocator('#projectArea iframe');
  const resume=frame.locator('#resumeLive');
  const label=frame.locator('#paper button.primary:visible');
  const inputs=[ui('#question'),frame.locator('#account'),frame.locator('#passcode')];
  const markers=['draft','account','passcode'].map(key=>key+'-private-'+Date.now());
  const redacted=text=>markers.forEach(value=>assert(!text.includes(value),'观察里不应出现草稿或现场表单'));
  async function observe(selector){
    await click('#watchAction');
    await ui('#watchAction[aria-pressed=true]').waitFor();
    await click(selector);
  }
  async function saveObservation(){
    await click('#watchAction[data-ready=true]');
    redacted(await ui('#watchReport').innerHTML());
    await click('#saveGesture');
    await ui('#watchReport').waitFor({state:'hidden'});
  }
  async function exported(i){
    const download=page.waitForEvent('download');
    await click('#history [data-export="'+i+'"]');
    const raw=readFileSync(await (await download).path(),'utf8');
    redacted(raw);
    return JSON.parse(raw).run;
  }
  await page.goto(origin);
  await resume.waitFor({state:'attached'});
  for(const [i,input] of inputs.entries())await input.fill(markers[i]);
  for(const reviewing of [false,true]){
    if(reviewing)await click('#path [data-step="5"]');
    await ui('#path [data-step="5"][aria-pressed=true]').waitFor();
    assert.equal(await resume.isVisible(),reviewing);
    assert.equal((await label.innerText()).trim(),reviewing?'登录中…':'登录');
    await observe('#path [data-step="6"]');
    await resume.waitFor();
    assert.equal((await label.innerText()).trim(),'登录中…');
    await saveObservation();
  }
  await resume.click();
  for(const [i,input] of inputs.entries())assert.equal(await input.inputValue(),markers[i]);
  await page.reload();
  await ui('#path [aria-pressed=true]').waitFor();
  await click('nav [data-view=history]');
  await ui('#history [data-load="1"]').waitFor();
  const saved=[await exported(0),await exported(1)];
  assert.deepEqual(saved.map(r=>r.from.reviewing),[true,false]);
  assert(saved[0].steps.length>0);
  assert.deepEqual(saved[0].steps,saved[1].steps);
  for(const [i,mode] of ['回看','现场'].entries()){
    const title=saved[i].title;
    assert.match(title,/漫屿/);
    assert(title.includes(mode),title);
    assert((await ui('#history [data-load="'+i+'"]').innerText()).includes(title));
  }
  await click('#history [data-load="0"]');
  await ui('[data-self-summary]').waitFor();
  await click('#compare');
  const comparison=await ui('#content p').filter({hasText:'起点不同'}).innerText();
  assert.match(comparison,/当前.*回看.*另一条.*现场/);
  assert.match(comparison,/工作台.*同步写入/);
  assert.equal(await ui('#content .match.same').count(),saved[0].steps.length);
  console.log('PASS 漫屿第 6 → 7 步：现场与回看起点不同，工作台写入相同；重开、对比、表单隔离');

  // Two opposite choices from a clean lab, then change an existing choice.
  // No experiment runs: the observer must not supply a verdict.
  const choice=ui('#lab [data-predict][aria-pressed=true]');
  for(const [button,label,previous] of [['same','保持不变'],['change','会改变'],['same','保持不变','会改变']]){
    if(!previous){
      await page.goto(origin);
      await resume.waitFor({state:'attached'});
      for(const [i,input] of inputs.entries())await input.fill(markers[i]);
      await click('nav [data-view=lab]');
      assert.equal(await choice.count(),0);
    }else assert.equal(await choice.innerText(),previous);
    await observe('#lab [data-predict="'+button+'"]');
    assert.equal(await choice.innerText(),label);
    await saveObservation();
    assert.equal(await ui('#question').inputValue(),markers[0]);
    assert.equal(await ui('#results .result').count(),0);
  }
  // The selected prediction is unchanged. Check node identity independently
  // of the trace: the button is replaced despite identical serialized HTML.
  const originalButton=await choice.elementHandle();
  const markup=await ui('#lab').innerHTML();
  await observe('#lab [data-predict=same]');
  assert.equal(await choice.innerText(),'保持不变');
  assert.equal(await ui('#lab').innerHTML(),markup);
  assert.equal(await originalButton.evaluate(b=>b.isConnected),false);
  await click('#watchAction[data-ready=true]');
  redacted(await ui('#watchReport').innerHTML());
  assert.match(await ui('#watchReport p').first().innerText(),/点击前：保持不变；点击后：保持不变/);
  const replaced=ui('#watchReport details').filter({hasText:'网页内容相同，子节点变了'});
  await replaced.locator('summary').click();
  assert.match(await replaced.locator('.target code').textContent(),/root\.innerHTML/);
  await click('#discardGesture');
  assert.equal(await ui('#results .result').count(),0);
  console.log('PASS 再点同一预测：内容与选择不变，但原按钮被替换，可回看实际写入行');
  await page.reload();
  await ui('#path [aria-pressed=true]').waitFor();
  await click('nav [data-view=history]');
  await ui('#history [data-load="2"]').waitFor();
  const switched=await exported(0),change=await exported(1),same=await exported(2);
  assert.deepEqual(switched.prediction,{before:'会改变',clicked:'保持不变',after:'保持不变'});
  assert.deepEqual(change.prediction,{before:'未选择',clicked:'会改变',after:'会改变'});
  assert.deepEqual(same.prediction,{before:'未选择',clicked:'保持不变',after:'保持不变'});
  assert.match(change.title,/会改变/);
  assert.match(same.title,/保持不变/);
  assert.deepEqual(change.steps,same.steps);
  assert(change.steps.some(s=>s.file==='studio/lab.js'&&s.values.属性==='innerHTML'&&s.via?.length));
  await click('#history [data-load="1"]');
  await ui('[data-self-summary]').waitFor();
  await click('#compare');
  const choices=ui('#content p').filter({hasText:'点选的预测不同'});
  assert.match(await choices.innerText(),/起点不同/);
  await ui('#other').selectOption('1');
  assert.doesNotMatch(await choices.innerText(),/起点不同/);
  assert.match(await choices.innerText(),/当前.*会改变.*另一条.*保持不变/);
  assert.match(await ui('#content').innerText(),/工作台的同步写入/);
  assert.equal(await ui('#content .match.same').count(),change.steps.length);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS 相反预测、相同工作台写入；区分起点与点选意图，无表单或草稿泄露');
  await verifyPendingDecision(browser,origin);
}

// A new result can be prepended while the comparison dialog is open.
// Hold the third real response; never replace the measured values.
async function verifyPendingDecision(browser,origin){
  const page=await browser.newPage({viewport:{width:1420,height:960}});
  page.setDefaultTimeout(8000);
  const endpoint=origin+'/api/studio/contrast',gate=Promise.withResolvers(),errors=[];
  let requests=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    if(req.method()==='POST'&&req.url()===endpoint){
      if(++requests!==3)return route.continue();
      const response=await route.fetch({maxRedirects:0});
      await gate.promise;
      return route.fulfill({response});
    }
    errors.push(req.method()+' '+req.url());
    return route.abort();
  });
  const ui=q=>page.locator(q),results=ui('#results .result');
  async function run(prediction){
    await ui('#lab [data-predict="'+prediction+'"]').click();
    await ui('#test').click();
  }
  try{
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    await ui('nav [data-view=lab]').click();
    await run('same');
    const target=results.filter({hasText:'运行前预测：打开手记保持不变'});
    assert.equal(await target.locator('.verdict').innerText(),'冲突');
    const values=await target.locator('.paired strong').allInnerTexts();
    assert.deepEqual(values,['否','是']);
    await run('change');
    const review=results.filter({hasText:'运行前预测：打开手记会改变'});
    assert.equal(await review.locator('.verdict').innerText(),'支持');
    await ui('#change').selectOption({label:'改为空账号'});
    await Promise.all([page.waitForRequest(endpoint),run('change')]);
    await review.locator('[data-check-decision]').click();
    await ui('#otherPrediction').waitFor();
    assert.equal(await results.count(),2);
    gate.resolve();
    await results.filter({hasText:'改为空账号'}).waitFor();
    assert.equal(await results.count(),3);
    assert.equal(await target.evaluate(node=>node.open),false);
    await ui('#otherPrediction').click();
    await ui('#modal').waitFor({state:'hidden'});
    assert.equal(await target.evaluate(node=>node.open),true,'应展开原来猜保持不变的那次实验');
    assert.deepEqual(await target.locator('.paired strong').allInnerTexts(),values);
    assert.equal(requests,3);
    assert.deepEqual(errors,[]);
    console.log('PASS 重算弹窗期间有新结果插入，仍能打开原来的相反预测');
  }finally{
    gate.resolve();
    await page.close();
  }
}
