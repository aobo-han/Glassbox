import assert from 'node:assert/strict';

// The original observation, the two replicas, and the verdict about our
// prediction all use the words 支持/冲突. They are not interchangeable.
export async function verifySourceSelf(browser,origin){
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(10000);
  const endpoint=origin+'/api/studio/self/run',posts=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    if(req.method()==='POST'&&req.url()===endpoint){
      posts.push(req.postDataJSON());return route.continue();
    }
    errors.push(req.method()+' '+req.url());return route.abort();
  });
  const ui=s=>page.locator(s),click=s=>ui(s).click();
  const uses=ui('#content .uses'),articles=ui('#sourceTrials article');
  const results=ui('#results .result'),file='studio/records.js',title='计算显示结果';
  const verdict=articles.filter({hasText:'原实验的判定'});
  async function run(selector){
    const response=page.waitForResponse(endpoint,{timeout:45000});
    await click(selector);
    const res=await response,data=await res.json();
    assert.equal(res.status(),200,data.error);
    return data;
  }
  async function observe(action){
    const selector='[data-self-action="'+action+'"]';
    const trace=await run(selector);
    await ui(selector+'[aria-current=true]').waitFor();
    const i=trace.steps.findIndex(s=>s.file===file&&s.title===title);
    assert(i>=0);
    assert.equal(trace.steps[i].values.工作台判定,'支持');
    await click('#path [data-step="'+i+'"]');
    await click('#source');
    assert.equal(await ui('#files').inputValue(),file);
    assert.equal(await ui('#editor .target').getAttribute('data-line'),String(trace.steps[i].line));
    return trace;
  }
  async function trial(option){
    const count=await results.count();
    await ui('#option').selectOption(option);
    await click('#lab [data-predict=same]');
    const measured=await run('#test');
    await results.nth(count).waitFor({state:'attached'});
    return measured;
  }
  async function openVerdict(id,count){
    const before=posts.length;
    await verdict.locator('[data-open-trial]').click();
    await ui('#modal').waitFor({state:'hidden'});
    await ui('#lab').waitFor();
    assert.equal(await ui('#runs').inputValue(),id);
    assert.equal(await results.count(),count);
    const target=results.last();
    assert(await target.evaluate(el=>el.open));
    assert.match(await target.locator(':scope > summary').innerText(),/原实验的判定/);
    assert.equal(await target.locator('.verdict').innerText(),'冲突');
    assert.deepEqual(await target.locator('.paired strong').allInnerTexts(),['支持','冲突']);
    assert.equal(posts.length,before);
  }
  try{
    await page.goto(origin);
    await ui('#projectArea iframe').waitFor();
    await click('#project');
    await click('[data-project=self]');
    const original=await observe('prediction');
    const originalUses=await uses.innerText();
    assert.equal(await uses.locator('[data-use]').count(),1);
    assert(originalUses.includes(title));
    assert.equal(await articles.count(),0);
    await click('#dismiss');
    await click('nav [data-view=lab]');
    const measured=await trial('reverse');
    assert.deepEqual([measured.before,measured.after],['支持','冲突']);
    const paths=results.first().locator('.pathdiff');
    await paths.locator(':scope > summary').click();
    const row=paths.locator('.match').filter({hasText:title});
    const sides=row.locator('[data-file="'+file+'"]');
    assert.equal(await sides.count(),2);
    assert.match(await sides.first().innerText(),/工作台判定：支持/);
    assert.match(await sides.last().innerText(),/工作台判定：冲突/);
    await sides.last().click();
    assert.equal(await ui('#files').inputValue(),file);
    assert.equal(await ui('#editor .target').getAttribute('data-line'),await sides.last().getAttribute('data-at'));
    assert.equal(await uses.innerText(),originalUses);
    assert.equal(await uses.locator('[data-use]').count(),1);
    assert.equal(await articles.count(),1);
    const proof=(await verdict.innerText()).replace(original.title,'');
    assert.match(proof,/只反转原实验的预测/);
    assert.match(proof,/基准[\s\S]*支持/);
    assert.match(proof,/改动[\s\S]*冲突/);
    assert((proof.match(/冲突/g)||[]).length>=2,proof);
    assert(proof.includes(title));
    await openVerdict(original.id,1);

    // Same code, same intervention, different question. From a different
    // operation, deliberately select the older of the two experiments.
    const second=await trial('reverse-result');
    assert.equal(second.before,second.after);
    assert.equal(await results.first().locator('.verdict').innerText(),'支持');
    await click('nav [data-view=live]');
    const other=await observe('contrast');
    assert.notEqual(original.id,other.id);
    assert.equal(await uses.locator('[data-use]').count(),2);
    assert.equal(await articles.count(),2);
    assert.equal(await articles.filter({hasText:'改动副本的实测结果'}).count(),1);
    await openVerdict(original.id,2);
    await click('nav [data-view=live]');
    assert.equal(await ui('#projectArea [data-self-summary]').innerText(),original.summary);
    assert.equal(await ui('[data-self-action=prediction]').getAttribute('aria-current'),'true');
    assert.deepEqual(posts.map(p=>p.optionId||p.action),['prediction','reverse','reverse-result','contrast']);
    assert.deepEqual(errors,[]);
    console.log('PASS 从判定源码分清原步骤、两份副本和实验判定；跨操作回到较早的原实验，未重跑');
  }finally{await page.close()}
}
