import assert from 'node:assert/strict';

// Two expressions share a line, key and initial value. Only A and B
// use the same expression. B requires a trusted event; it cannot be replayed.
export async function verifyPlaceIdentity(browser,origin){
  const page=await browser.newPage({viewport:{width:1380,height:920}});
  page.setDefaultTimeout(6000);
  const errors=[],prefix='Z'.repeat(97);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    errors.push(req.method()+' '+req.url());return route.abort();
  });
  const ui=s=>page.locator(s),click=s=>ui(s).click();
  const work=page.frameLocator('#projectArea iframe');
  const id=()=>ui('#runs').inputValue();
  async function act(name){
    const prev=await id();
    await work.locator('#'+name).click();
    await page.waitForFunction(last=>document.querySelector('#runs').value!==last,prev);
    assert.equal(await work.locator('output').textContent(),prefix+({X:'8',C:'7 '}[name]??'7'));
    return id();
  }
  async function save(){
    const key=await id();
    await click('#save');
    await click('#confirm');
    await page.waitForFunction(async key=>(await (await import('/studio/records.js')).list()).some(s=>s.id===key),key);
  }
  async function trial(verdict){
    const box=await work.locator('output').boundingBox();
    await click('#pickChange');
    await ui('#pickOverlay').waitFor();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await click('.pick-evidence [data-test-text]');
    await ui('#change').selectOption(await ui('#change option[value^="read-"]').getAttribute('value'));
    await ui('#readValue').fill('5');
    await click('#lab [data-predict=change]');
    await click('#test');
    assert.equal(await ui('#results .verdict').innerText(),verdict);
    await save();
  }
  try{
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    await page.evaluate(prefix=>{
      const html='<title>Read sites</title><button id="X">X</button><button id="C">C</button>'+
        '<button id="A">A</button><button id="B">B</button><output style="display:block;word-break:break-all"></output>'+
        '<script src="app.js"></script>';
      const script=[
        'const out=document.querySelector("output"),prefix="'+prefix+'";',
        'localStorage.setItem("n","7");',
        'document.querySelector("#X").onclick=()=>{out.textContent=prefix+"8"};',
        'function render(e){',
        '  if(this.id==="C"){localStorage.getItem("n");out.textContent=prefix+"7 "}else out.textContent=prefix+localStorage.getItem("n")+(this.id==="B"&&!e.isTrusted?"?":"");',
        '}',
        'for(const button of document.querySelectorAll("#A,#B,#C"))button.onclick=render;'
      ].join('\n');
      const list=new DataTransfer();
      list.items.add(new File([html],'index.html'));
      list.items.add(new File([script],'app.js'));
      const input=document.querySelector('#dir');
      input.files=list.files;input.dispatchEvent(new Event('change'));
    },prefix);
    await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
    await act('X');await save();
    await act('C');await save();
    const a=await act('A');
    await trial('支持');
    assert.deepEqual(await ui('#results .paired strong').allInnerTexts(),[prefix+'7',prefix+'5']);
    await click('[data-view=live]');
    const b=await act('B');
    await trial('证据不足');
    await click('#results .result [data-file="app.js"]');
    const summary=ui('#sourceTrials');
    assert.match(await summary.locator(':scope > small').innerText(),/改变 1 次，相同 0 次，证据不足 1 次/);
    const failed=summary.locator('article').filter({hasText:'「B」'});
    assert.match(await failed.innerText(),/只记录了实验条件/);
    assert.equal(await failed.locator('[data-reveal-trial]').count(),0);
    await failed.locator('[data-open-trial]').click();
    assert.equal(await ui('#runs').inputValue(),b);
    await click('#results [data-check-decision]');
    await click('#reversePrediction');
    assert.match(await ui('#alternativeVerdict').innerText(),/证据不足/);
    await click('#dismiss');

    // Restore a single snapshot. The other saved actions must be
    // discoverable without repeating any of their clicks.
    await page.reload();
    await ui('#path [aria-pressed=true]').waitFor();
    await click('nav [data-view=history]');
    await ui('#history [data-load]').filter({hasText:'「A」'}).click();
    await click('#confirm');
    await page.waitForFunction(key=>document.querySelector('#runs').value===key,a);
    await click('#whereElse');
    const rows=ui('#placeHistory tbody tr:visible');
    assert.equal(await rows.count(),4);
    assert((await rows.filter({hasText:'「X」'}).innerText()).includes(prefix+'8'));
    await ui('#placeHistory input[type=checkbox]').check();
    assert.equal(await rows.count(),3);
    for(const name of ['A','B','C']){
      assert((await rows.filter({hasText:'「'+name+'」'}).innerText()).includes(prefix+'7'));
    }
    await click('#dismiss');
    await click('nav [data-view=lab]');
    await click('#results [data-linked-read] summary');
    const linked=ui('#results [data-linked-read]');
    assert.equal(await linked.locator('[data-try-other]').count(),1);
    assert.equal(await linked.locator('[data-try-other]').getAttribute('data-try-other'),b);
    assert.match(await linked.innerText(),/「B」[\s\S]*证据不足/);
    assert.doesNotMatch(await linked.innerText(),/「C」|还没试过/);
    assert.deepEqual(errors,[]);
    console.log('PASS 重开后同文合并空白、区分 96 字以后的差异；同一行不同读取不串，未复现不算未尝试');
  }finally{await page.close()}
}
