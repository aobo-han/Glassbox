import assert from 'node:assert/strict';

// A source line can be in the original trace, in a trial, or both. A second
// trial reverses the numbers at the same site but must not displace the first.
export async function verifySourceValues(browser,origin){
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
  const ui=s=>page.locator(s),click=s=>ui(s).click();
  const work=page.frameLocator('#projectArea iframe'),output=work.locator('output');
  const results=ui('#results .result'),trials=ui('#sourceTrials');
  const id=()=>ui('#runs').inputValue();
  const live=()=>output.evaluate(el=>[el.textContent,localStorage.getItem('tide'),
    document.querySelector('#book').value,document.querySelector('#pages').value]);
  async function add(){
    const prev=await id();
    await work.locator('button').click();
    await page.waitForFunction(key=>document.querySelector('#runs').value!==key,prev);
  }
  async function trial(before,after){
    const n=await results.count();
    await click('#lab [data-predict=change]');
    await click('#test');
    await results.nth(n).waitFor({state:'attached'});
    assert.equal(await results.first().locator('.verdict').innerText(),'支持');
    assert.deepEqual(await results.first().locator('.paired strong').allInnerTexts(),[before,after]);
  }
  async function checkSource(file,line,count){
    await trials.waitFor();
    assert.equal(await ui('#files').inputValue(),file);
    assert.equal(await ui('#editor .target').getAttribute('data-line'),String(line));
    assert.equal(await ui('.uses [data-use]').count(),count);
    assert.equal(await ui('.uses [data-open-trial]').count(),0);
    return trials.innerText();
  }
  async function source(file,line,count){
    await results.first().locator('tbody [data-file="'+file+'"][data-at="'+line+'"]').last().click();
    return checkSource(file,line,count);
  }
  try{
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    await click('#project');
    await click('[data-project=reading]');
    await output.filter({hasText:'0 /'}).waitFor();
    await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
    await add();
    assert.match(await output.innerText(),/^24 \/ 192/);
    await add();
    const key=await id(),state=await live();
    const full=state[0],changed='36 / 192 页 · 还剩 156 页';
    assert.deepEqual(state,['48 / 192 页 · 还剩 144 页','48','tide','24']);
    await click('#pickChange');
    await ui('#pickOverlay').waitFor();
    const box=await output.boundingBox();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await click('.pick-evidence [data-test-text]');
    await ui('#change').selectOption(await ui('#change option[value^="read-"]').getAttribute('value'));
    await ui('#readValue').fill('12');
    await trial(full,changed);

    // Two submissions plus the initial open. Neither replica was a fourth
    // operation. The min call is observed only in the isolated experiment.
    const written=await source('main.js',23,3);
    assert(written.includes(full)&&written.includes(changed),written);
    await click('#dismiss');
    const read=await source('lib/storage.js',2,3);
    assert.match(read,/\b24\b/);
    assert.match(read,/\b12\b/);
    await click('#dismiss');
    const calc=await source('main.js',20,0);
    assert.match(calc,/取较小值/);
    assert.match(calc,/192 和 48/);
    assert.match(calc,/192 和 36/);
    await click('#content [data-map]');
    await ui('#map [data-trial-site="20"]').first().click();
    assert.match(await checkSource('main.js',20,0),/192 和 48/);
    await click('#dismiss');
    await click('nav [data-view=lab]');
    await results.first().locator('[data-restore-calc]').click();
    await trial(changed,full);
    await source('lib/storage.js',2,3);
    const filter=trials.locator('[data-tested-filter]');
    await filter.check();
    const selected=trials.locator('article:visible');
    assert.equal(await selected.count(),1);
    assert.doesNotMatch(await selected.innerText(),/取较小值返回/);
    await click('#dismiss');
    await source('main.js',20,0);
    await filter.check();
    assert.equal(await selected.count(),1);
    assert.match(await selected.innerText(),/取较小值返回/);
    await filter.uncheck();
    const previous=trials.locator('article').filter({hasText:'192 和 48'});
    assert.equal(await previous.count(),1);
    await previous.locator('[data-open-trial]').click();
    await ui('#modal').waitFor({state:'hidden'});
    assert.deepEqual(await results.evaluateAll(list=>list.map(el=>el.open)),[false,true]);
    assert.deepEqual(await results.last().locator('.paired strong').allInnerTexts(),[full,changed]);
    await click('nav [data-view=live]');
    assert.equal(await id(),key);
    assert.equal(await ui('#runs option').count(),3);
    assert.deepEqual(await live(),state);
    // A new operation arrives while the source viewer still shows the
    // previous three. Its first link must not become a link to the new one.
    await click('nav [data-view=lab]');
    await source('main.js',23,3);
    await work.locator('button').evaluate(b=>b.click());
    await page.waitForFunction(key=>document.querySelector('#runs').value!==key,key);
    await ui('.uses [data-use]').first().click();
    assert.equal(await id(),key);
    assert.equal(await ui('#runs option').count(),4);
    assert.deepEqual(errors,[]);
    console.log('PASS 源码反查分开原操作与实测：同处 48 → 36 / 36 → 48 可逐项回到原结果，现场仍是 48');
  }finally{await page.close()}
}
