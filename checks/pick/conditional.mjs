import assert from 'node:assert/strict';
import {requestContext} from '../../studio/investigation.js';
import {investigation} from '../../core/investigation.mjs';

async function withButton(browser,origin,fixture,exercise){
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
  const results=ui('#results .result'),latest=results.first(),original=results.last();
  const predict=p=>click('#lab [data-predict="'+p+'"]');
  async function trial(prediction,pair){
    const count=await results.count();
    await predict(prediction);
    await click('#test');
    await results.nth(count).waitFor({state:'attached'});
    assert.equal(await latest.locator('.verdict').innerText(),pair?'支持':'证据不足');
    if(pair)assert.deepEqual(await latest.locator('.paired strong').allInnerTexts(),pair);
  }
  try{
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    await page.evaluate(({html,script})=>{
      const list=new DataTransfer();
      list.items.add(new File([html],'index.html'));
      list.items.add(new File([script],'app.js'));
      const input=document.querySelector('#dir');
      input.files=list.files;input.dispatchEvent(new Event('change'));
    },fixture);
    await ui('#runs option').filter({hasText:'打开网页'}).waitFor({state:'attached'});
    const opened=await ui('#runs').inputValue();
    await work.locator('button').click();
    await page.waitForFunction(key=>document.querySelector('#runs').value!==key,opened);
    const box=await output.boundingBox();
    await click('#pickChange');
    await ui('#pickOverlay').waitFor();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    await click('.pick-evidence [data-test-text]');
    await exercise({page,ui,click,work,output,results,latest,original,predict,trial});
    assert.deepEqual(errors,[]);
  }finally{await page.close()}
}

async function verifyCheckboxes(browser,origin){
  const fixture={
    html:[
      '<title>Both fields</title>',
      '<input type="checkbox" name="ready">',
      '<input type="checkbox" name="approved">',
      '<button type="button">Apply</button>',
      '<output style="display:block">NO</output><script src="app.js"></script>'
    ].join('\n'),
    script:[
      'const ready=document.querySelector("[name=ready]");',
      'const approved=document.querySelector("[name=approved]");',
      'document.querySelector("button").onclick=()=>{',
      '  document.querySelector("output").textContent=ready.checked&&approved.checked?"YES":"NO";',
      '};'
    ].join('\n')
  };
  // Serve the same two files directly to a fresh browser page without
  // injecting the recorder. Reach all four states by real pointer clicks.
  const direct=await browser.newPage(),observed={};
  try{
    const base=origin+'/conditional/';
    await direct.route('**/*',route=>{
      const url=route.request().url();
      if(url===base)return route.fulfill({contentType:'text/html',body:fixture.html});
      if(url===base+'app.js')return route.fulfill({contentType:'text/javascript',body:fixture.script});
      return route.abort();
    });
    await direct.goto(base);
    for(const [state,toggle] of [['none'],['first','ready'],['both','approved'],['second','ready']]){
      if(toggle)await direct.locator('[name='+toggle+']').click();
      await direct.locator('button').click();
      observed[state]=await direct.locator('output').innerText();
    }
    assert.deepEqual(observed,{none:'NO',first:'NO',second:'NO',both:'YES'});
  }finally{await direct.close()}

  await withButton(browser,origin,fixture,async({page,ui,click,work,output,results,latest,trial})=>{
    const id=await ui('#runs').inputValue();
    for(const [name,state] of [['ready','first'],['approved','second']]){
      const option=ui('#change option').filter({hasText:name});
      if(state==='first')await ui('#change').selectOption(await option.getAttribute('value'));
      else{
        await latest.locator('[data-try-alone]').click();
        assert.equal(await ui('#change option:checked').innerText(),await option.innerText());
        assert.equal(await results.count(),1);
        assert(await ui('#test').isDisabled());
      }
      await trial('same',[observed.none,observed[state]]);
      assert((await latest.locator(':scope > summary').innerText()).includes(name));
    }
    // Persist only the single-field trials. Reconstruct their common
    // baseline after closing the entire workbench, not from open page state.
    await click('#save');
    await click('#confirm');
    await ui('#toast').filter({hasText:'已保存在本机'}).waitFor();
    await page.reload();
    await ui('#path [aria-pressed=true]').waitFor();
    await click('nav [data-view=history]');
    await ui('#history [data-load]').filter({hasText:'「Apply」'}).click();
    await click('#confirm');
    await page.waitForFunction(id=>document.querySelector('#runs').value===id,id);
    await click('nav [data-view=lab]');
    assert.equal(await results.count(),2);
    assert.match(await latest.locator(':scope > summary').innerText(),/approved/);
    await latest.locator('[data-with-condition]').click();
    assert.equal(await ui('#lab [data-predict][aria-pressed=true]').count(),0);
    assert(await ui('#test').isDisabled());
    assert.equal(await results.count(),2);
    await trial('change',[observed.second,observed.both]);
    const proof=latest.locator('[data-conditions]');
    const text=await proof.innerText();
    assert.match(text,/approved[\s\S]*ready/);
    assert.deepEqual(text.match(/\b(?:NO|YES)\b/g),[observed.none,observed.first,observed.second,observed.both]);
    await click('nav [data-view=live]');
    assert.equal(await work.locator('input:checked').count(),0);
    assert.equal(await output.innerText(),observed.none);
  });
  console.log('PASS 两个勾选框原页实点 NO / NO / NO / YES；重开两次单改后，固定第二项再改第一项得到 NO / YES');

  // Neither checked and both checked are equal. The selected comparison,
  // however, starts with one checked: YES -> NO, not NO -> NO.
  const exclusive={...fixture,script:fixture.script.replace('ready.checked&&','ready.checked!==')};
  await withButton(browser,origin,exclusive,async({page,ui,latest,trial,click})=>{
    await trial('change',['NO','YES']);
    await latest.locator('[data-try-alone]').click();
    await trial('change',['NO','YES']);
    await latest.locator('[data-with-condition]').click();
    await trial('change',['YES','NO']);
    assert.deepEqual((await latest.locator('[data-conditions]').innerText()).match(/\b(?:NO|YES)\b/g),['NO','YES','YES','NO']);
    await latest.locator('[data-check-decision]').click();
    await click('#reversePrediction');
    assert.deepEqual(await ui('#decisionReview .paired strong').allInnerTexts(),['YES','NO']);
    assert.match(await ui('#alternativeVerdict').innerText(),/冲突/);
    await click('#dismiss');
    await click('#save');
    await click('#confirm');
    await ui('#toast').filter({hasText:'已保存在本机'}).waitFor();
    const {project,run,focus}=await page.evaluate(async()=>(await (await import('/studio/records.js')).list())[0]);
    const ask=investigation(requestContext(project,run,focus,'判断用的是哪两个值？',run.results[0],[run]));
    ask.execute([{tool:'result',arg:''}],1);
    const proof=ask.packet.result;
    assert.deepEqual([proof.before,proof.after,proof.verdict],['YES','NO','支持']);
    assert.deepEqual(proof.rows.map(row=>[row.before,row.after]),[['NO','YES'],['YES','NO']]);
  });
  console.log('PASS 两项都改与原现场同为 NO；固定一项后为 YES → NO，判定、重算和离线引用都以 YES 为起点');

  // The form would return YES if submitted, but the click handler vetoes
  // that particular combination. Replaying the old submit would invent it.
  const blocked={
    html:fixture.html.replace('<input','<form><input').replace('type="button"','type="submit"').replace('</output>','</output></form>'),
    script:fixture.script.replace('document.querySelector("button").onclick=()=>{',
      'document.querySelector("button").onclick=e=>{if(ready.checked&&approved.checked)e.preventDefault()};document.querySelector("form").onsubmit=()=>{')
  };
  await withButton(browser,origin,blocked,async({ui,latest,trial,click,work,output})=>{
    for(const name of ['ready','approved']){
      await ui('#change').selectOption(await ui('#change option').filter({hasText:name}).getAttribute('value'));
      await trial('same',['NO','NO']);
    }
    await latest.locator('[data-with-condition]').click();
    await trial('change',null);
    assert.match(await latest.innerText(),/拦下|无法验证输入/);
    await latest.locator('[data-file]').filter({hasText:'试验项'}).click();
    const failed=ui('#sourceTrials article').filter({hasText:'本次判定：证据不足'});
    assert.match(await failed.innerText(),/只记录了实验条件/);
    assert.equal(await failed.locator('[data-reveal-trial]').count(),0);
    await failed.locator('[data-open-trial]').click();
    assert.equal(await latest.locator('.verdict').innerText(),'证据不足');
    await click('nav [data-view=live]');
    await work.locator('[name=ready]').check();
    await work.locator('[name=approved]').check();
    await work.locator('button').click();
    assert.equal(await output.innerText(),'NO');
  });
  console.log('PASS 两个勾选同时出现时页面取消提交；不能拿原提交给新预测打分');
}

// Neither return alone is enough to change the text. In the counterexample
// forcing A also changes B's operands from [9,6] to [8,6], but B still
// returns 6. Matching on source and return alone would accept a false pair.
export async function verifyConditional(browser,origin){
  for(const interferes of [false,true]){
    const html='<title>Both returns</title><button>Apply</button>'+
      '<output style="display:block">9</output><script src="app.js"></script>';
    const script=[
      'localStorage.setItem("n","9");',
      'const out=document.querySelector("output");',
      'document.querySelector("button").onclick=()=>{',
      '  const n=Number(localStorage.getItem("n"));',
      '  const a=Math.min(9,n+1);',
      interferes?'  const b=Math.min(n<7&&a>7?8:9,n+1);':'  const b=Math.min(9,n+1);',
      '  out.textContent=a>7&&b>7?"9":"6";',
      '};'
    ].join('\n');
    await withButton(browser,origin,{html,script},async({page,ui,click,output,results,latest,original,predict,trial})=>{
      await ui('#change').selectOption(await ui('#change option[value^="read-"]').getAttribute('value'));
      await ui('#readValue').fill('5');
      await trial('change',['9','6']);
      for(const line of interferes?[6,5]:[5,6]){
        if(!await original.evaluate(e=>e.open))await original.locator(':scope > summary').click();
        const row=original.locator('tr').filter({hasText:'app.js:'+line});
        await row.locator('[data-restore-calc]').click();
        await trial('same',['6','6']);
      }

      // An answer about one isolated change is not a prediction about
      // the same change with the other return held fixed.
      await predict('same');
      const combine=latest.locator('[data-with-condition]');
      assert.equal(await combine.count(),1);
      assert(await combine.isVisible());
      let frames=0;
      page.on('frameattached',()=>frames++);
      await combine.click();
      assert.equal(await ui('#lab [data-predict][aria-pressed=true]').count(),0);
      assert(await ui('#test').isDisabled());
      assert.equal(await results.count(),3);
      assert.equal(frames,0);
      await trial('change',interferes?null:['6','9']);
      if(!interferes){
        const proof=latest.locator('[data-conditions]');
        const text=(await proof.innerText()).replace(/app\.js:\d+(?::\d+)?/g,'');
        assert((text.match(/\b6\b/g)||[]).length>=3,text);
        assert.match(text,/\b9\b/);
        for(const [line,variable] of [[5,'a'],[6,'b']]){
          await proof.locator('[data-file="app.js"][data-at="'+line+'"]').first().click();
          assert((await ui('#editor .target code').textContent()).includes('const '+variable+'=Math.min'));
          await click('#dismiss');
        }
        frames=0;
        await latest.locator('[data-check-decision]').click();
        await click('#reversePrediction');
        assert.match(await ui('#alternativeVerdict').innerText(),/冲突/);
        assert.deepEqual(await ui('#decisionReview .paired strong').allInnerTexts(),['6','9']);
        await click('#dismiss');
        assert.equal(frames,0);
        assert.deepEqual(await results.locator('.verdict').allTextContents(),['支持','支持','支持','支持']);
        assert.deepEqual(await results.locator('.paired strong').allTextContents(),['6','9','6','6','6','6','9','6']);
      }
      await click('nav [data-view=live]');
      assert.equal(await output.textContent(),'9');
    });
  }
  console.log('PASS 两处单改各为 6 / 6，固定一处后再改另一处为 6 / 9；若另一处的实参漂移却同值，证据不足');
  await verifyCheckboxes(browser,origin);
}
