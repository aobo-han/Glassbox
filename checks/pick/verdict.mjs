import assert from 'node:assert/strict';

// The work can itself display the placeholder used for an empty result.
// Test both directions of the link between opposite predictions.
export async function verifyVerdict(browser,origin){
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
  const work=page.frameLocator('#projectArea iframe');
  const results=ui('#results .result');
  async function distinct(scope){
    const pair=await scope.locator('.paired strong').allInnerTexts();
    assert.equal(pair.length,2);
    assert.notEqual(pair[0],pair[1],'A literal placeholder must not look like an empty string.');
  }
  async function pickOutput(inputs,expression,expected){
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    await page.evaluate(([inputs,expression])=>{
      const html=inputs+'<button>Show</button><output></output><script src="app.js"></script>';
      const js='document.querySelector("button").onclick=()=>{document.querySelector("output").textContent='+expression+';};';
      const list=new DataTransfer();
      list.items.add(new File([html],'index.html'));
      list.items.add(new File([js],'app.js'));
      const input=document.querySelector('#dir');
      input.files=list.files;input.dispatchEvent(new Event('change'));
    },[inputs,expression]);
    await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
    const id=await ui('#runs').inputValue();
    await work.locator('button').click();
    await page.waitForFunction(prev=>document.querySelector('#runs').value!==prev,id);
    const output=work.locator('output');
    assert.equal(await output.innerText(),expected);
    await click('#pickChange');
    await ui('#pickOverlay').waitFor();
    const box=await output.boundingBox();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await click('.pick-evidence [data-test-text]');
  }
  async function predict(prediction){
    const n=await results.count();
    await click('#lab [data-predict="'+prediction+'"]');
    await click('#test');
    await results.nth(n).waitFor({state:'attached'});
  }
  try{
    await pickOutput('<input value="（空）">','document.querySelector("input").value','（空）');
    for(const prediction of ['change','same']){
      await predict(prediction);
      await distinct(results.first());
    }
    assert.deepEqual(await results.locator('.verdict').allInnerTexts(),['冲突','支持']);
    for(const i of [0,1]){
      const from=results.nth(i),to=results.nth(1-i);
      if(await to.evaluate(el=>el.open))await to.locator('summary').first().click();
      assert(await from.evaluate(el=>el.open));
      await from.locator('[data-check-decision]').click();
      await distinct(ui('#decisionReview'));
      await click('#otherPrediction');
      await ui('#decisionReview').waitFor({state:'hidden'});
      assert(await to.evaluate(el=>el.open));
    }
    console.log('PASS 实测与重算都区分字面「（空）」和空串；相同改动的相反预测可双向核对。');

    // Identical controls, but only the first value participates in the sum.
    // Choose the field under “只改一项” without changing the selected output.
    await pickOutput('<input name="amount" value="2">\n'.repeat(2),
      'Number(document.querySelector("input").value)+1','3');
    const labels=await ui('#change option').allInnerTexts();
    assert.equal(labels.length,2);
    assert.notEqual(labels[0],labels[1]);
    const metric=await ui('#option option:checked').innerText();
    for(const [i,label] of labels.entries()){
      assert(label.includes('amount')&&label.includes('index.html:'+(i+1)),label);
      await ui('#change').selectOption({label});
      assert.equal(await ui('#option option:checked').innerText(),metric);
      await predict('change');
      const last=results.first();
      assert.deepEqual(await last.locator('.paired strong').allInnerTexts(),['3',i===0?'1':'3']);
      assert.equal(await last.locator('.verdict').innerText(),i===0?'支持':'冲突');
      await last.locator('[data-check-decision]').click();
      assert((await ui('#decisionReview').innerText()).includes(label));
      await click('#dismiss');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS 同名字段分开选，保持观察项和预测不变：只改第一项 3 → 1，第二项 3 → 3。');
  }finally{await page.close()}
}
