import assert from 'node:assert/strict';
import {requestContext} from '../../studio/investigation.js';
import {investigation} from '../../core/investigation.mjs';

// Both calls see identical inputs, and both return 9 → 6. Only the second
// call feeds the displayed text. The first is a negative control.
export async function verifyCalculation(browser,origin){
  const page=await browser.newPage({viewport:{width:1380,height:920}});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    errors.push(req.method()+' '+req.url());return route.abort();
  });
  const ui=s=>page.locator(s),click=s=>ui(s).click();
  const work=page.frameLocator('#projectArea iframe'),output=work.locator('output');
  const results=ui('#results .result'),original=results.last();
  const predict=p=>click('#lab [data-predict="'+p+'"]');
  async function trial(prediction,before,after){
    const count=await results.count();
    await predict(prediction);
    await click('#test');
    await results.nth(count).waitFor({state:'attached'});
    assert.equal(await results.first().locator('.verdict').innerText(),'支持');
    assert.deepEqual(await results.first().locator('.paired strong').allInnerTexts(),[before,after]);
  }
  async function prepare(line,count){
    if(!await original.evaluate(e=>e.open))await original.locator(':scope > summary').click();
    assert.equal(await original.locator('[data-restore-calc]').count(),2);
    const location='app.js:'+line;
    const row=original.locator('tr').filter({hasText:location});
    await row.locator('[data-restore-calc]').click();
    assert((await ui('#change option:checked').textContent()).includes(location));
    assert.equal(await ui('#lab [data-predict][aria-pressed=true]').count(),0);
    assert(await ui('#test').isDisabled());
    assert.equal(await results.count(),count);
  }
  async function checkResults(){
    assert.deepEqual(await results.locator('.paired strong').allTextContents(),['6','9','6','6','9','6']);
    assert.deepEqual(await results.locator('.verdict').allTextContents(),['支持','支持','支持']);
    assert.match(await results.nth(0).locator(':scope > summary').textContent(),/app\.js:6/);
    assert.match(await results.nth(1).locator(':scope > summary').textContent(),/app\.js:5/);
  }
  try{
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    await page.evaluate(()=>{
      const html='<title>Calculation</title><button id="Apply">Apply</button>'+
        '<output style="display:block">9</output><script src="app.js"></script>';
      const script=[
        'localStorage.setItem("n","9");',
        'const out=document.querySelector("output");',
        'document.querySelector("button").onclick=()=>{',
        '  const n=Number(localStorage.getItem("n"));',
        '  localStorage.setItem("stamp",String(Math.min(9,n+1)));',
        '  out.textContent=String(Math.min(9,n+1));',
        '};'
      ].join('\n');
      const list=new DataTransfer();
      list.items.add(new File([html],'index.html'));
      list.items.add(new File([script],'app.js'));
      const input=document.querySelector('#dir');
      input.files=list.files;input.dispatchEvent(new Event('change'));
    });
    await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
    const opened=await ui('#runs').inputValue();
    await work.locator('#Apply').click();
    await page.waitForFunction(key=>document.querySelector('#runs').value!==key,opened);
    const key=await ui('#runs').inputValue();
    const box=await output.boundingBox();
    await click('#pickChange');
    await ui('#pickOverlay').waitFor();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await click('.pick-evidence [data-test-text]');
    await ui('#change').selectOption(await ui('#change option[value^="read-"]').getAttribute('value'));
    await ui('#readValue').fill('5');
    await trial('change','9','6');
    const readRow=original.locator('.pathdiff .match').filter({hasText:'只换这一次读到的数'});
    assert.equal(await readRow.locator('button').count(),2);
    assert.match(await readRow.textContent(),/读取本地数据/);
    await prepare(5,1);
    await trial('same','6','6');
    await predict('same'); // Leave a pending answer for the first site.
    await prepare(6,2);
    await trial('change','6','9');
    await checkResults();
    await click('nav [data-view=live]');
    assert.equal(await ui('#runs').inputValue(),key);
    assert.deepEqual(await output.evaluate(el=>[el.textContent,localStorage.n,localStorage.stamp]),['9','9','9']);

    await click('#save');
    await click('#confirm');
    await ui('#toast').filter({hasText:'已保存在本机'}).waitFor();
    await page.reload();
    await ui('#path [aria-pressed=true]').waitFor();
    await click('nav [data-view=history]');
    await ui('#history [data-load]').filter({hasText:'「Apply」'}).click();
    await click('#confirm');
    await page.waitForFunction(id=>document.querySelector('#runs').value===id,key);
    await click('nav [data-view=lab]');
    await checkResults();
    const frames=[];
    page.on('frameattached',frame=>frames.push(frame));
    await results.first().locator('[data-check-decision]').click();
    await click('#reversePrediction');
    assert.match(await ui('#alternativeVerdict').innerText(),/冲突/);
    assert.deepEqual(await ui('#decisionReview .paired strong').allInnerTexts(),['6','9']);
    await click('#dismiss');
    await checkResults();
    assert.equal(frames.length,0);
    // The page text did not change for the first calculation. Switching
    // the predicted outcome to storage should reveal the opposite effect.
    await prepare(5,3);
    await predict('same');
    const storage=ui('#option option').filter({hasText:'stamp'});
    assert.equal(await storage.count(),1);
    await ui('#option').selectOption(await storage.getAttribute('value'));
    assert(await ui('#test').isDisabled());
    await trial('change','「6」','「9」');
    const rows=results.first().locator('tbody tr');
    const outputRow=rows.filter({hasText:'最终文字'});
    assert.deepEqual(await outputRow.locator('td').evaluateAll(cells=>cells.slice(1).map(c=>c.firstChild.textContent)),['6','6']);
    assert.equal(await rows.filter({hasText:'存储「stamp」'}).locator('[data-at="5"]').count(),2);
    await click('#save');
    await click('#confirm');
    await page.waitForFunction(async id=>(await (await import('/studio/records.js')).list())
      .find(s=>s.id===id)?.run.results.length===4,key);
    const {project,run,focus}=await page.evaluate(async id=>(await (await import('/studio/records.js')).list())
      .find(s=>s.id===id),key);
    const inquiry=investigation(requestContext(project,run,focus,'究竟保存了几？',run.results[0],[run]));
    inquiry.execute([{tool:'result',arg:''}],1);
    const proof=inquiry.packet.result;
    assert.deepEqual([proof.before,proof.after],['「6」','「9」']);
    for(const [steps,n] of [[proof.baseline,'6'],[proof.variant,'9']])
      assert(steps.some(s=>s.values.键名==='stamp'&&s.values.之后===n));
    assert.deepEqual(errors,[]);
    console.log('PASS 同值计算各自复原：保存那行显示 6 / 6，写字那行 6 / 9；原现场、保存重开和反向重判不改实测值');
  }finally{await page.close()}
}
