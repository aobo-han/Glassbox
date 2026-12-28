import assert from 'node:assert/strict';

// One failed login owns a successful replica. A later successful login is
// a different operation, even though both contain the same numbered step.
export async function verifySourceTrials(browser,origin){
  const context=await browser.newContext({viewport:{width:1420,height:960}});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  const errors=[],posts=[];
  const allowed=['/api/studio/contrast','/api/login','/api/record'];
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin){
      if(req.method()==='GET')return route.continue();
      if(req.method()==='POST'&&allowed.includes(url.pathname)){
        posts.push(url.pathname);
        return route.continue();
      }
    }
    errors.push(req.method()+' '+url.pathname);
    return route.abort();
  });
  const ui=q=>page.locator(q),click=q=>ui(q).click();
  const selected=()=>ui('#runs').inputValue();
  const results=ui('#results .result');
  const ownerResult=results.filter({hasText:'改为与示例匹配的口令'});
  const trials=ui('#sourceTrials');
  const direct=ui('#content .uses [data-use]');
  async function run(prediction){
    const n=await results.count();
    await click('#lab [data-predict="'+prediction+'"]');
    await click('#test');
    await results.nth(n).waitFor({state:'attached'});
  }
  async function save(){
    await click('#save');
    await ui('#toast').filter({hasText:'已保存在本机'}).waitFor();
  }
  async function restore(owner){
    await page.reload();
    await ui('#path [aria-pressed=true]').waitFor();
    await click('nav [data-view=history]');
    await ui('#history [data-load]').filter({hasText:'口令不匹配'}).click();
    await ui('#toast').filter({hasText:'已恢复保存'}).waitFor();
    assert.equal(await selected(),owner);
    await click('nav [data-view=lab]');
    assert.equal(await results.count(),2);
    await ownerResult.locator(':scope > summary').click();
    await ownerResult.locator('.pathdiff > summary').click();
    assert.deepEqual(await ownerResult.locator('.pathdiff .headings b').allInnerTexts(),['原操作','改动副本']);
    assert.match(await ownerResult.locator('.pathdiff').innerText(),/未保存基准副本的步骤/);
    await ownerResult.locator('.pathdiff button').filter({hasText:'创建会话'}).click();
  }
  async function checkSource(includeLogin){
    assert.equal(await ui('#files').inputValue(),'server/login.js');
    assert.equal(await ui('#editor .target').getAttribute('data-line'),'20');
    assert.match(await ui('#editor .target code').textContent(),/issueSession\(member\.id\)/);
    assert.equal(await direct.count(),includeLogin?1:0);
    if(includeLogin)assert.match(await ui('#content .uses').innerText(),/登录成功/);
    const evidence=await trials.innerText();
    for(const part of ['口令不匹配','改动','创建会话'])assert(evidence.includes(part),evidence);
    assert.doesNotMatch(evidence,/改为空账号/);
    assert.equal(await trials.locator('[data-open-trial]').count(),1);
  }
  async function follow(owner){
    const before=posts.slice();
    await trials.locator('[data-open-trial]').click();
    await ui('#results .result[open]').filter({hasText:'改为与示例匹配的口令'}).waitFor();
    assert.equal(await selected(),owner);
    assert.equal(await results.count(),2);
    assert.equal(await ownerResult.locator('.verdict').innerText(),'支持');
    assert.deepEqual(await ownerResult.locator('.paired strong').allInnerTexts(),['否','是']);
    assert.deepEqual(posts,before,'回查原实验不应再执行对照或登录');
  }
  try{
    await page.goto(origin);
    await ui('#path [aria-pressed=true]').waitFor();
    const owner=await selected();
    await click('nav [data-view=lab]');
    await run('change');
    // The target is no longer the most recent result after this trial.
    await ui('#change').selectOption({label:'改为空账号'});
    await run('same');
    await save();
    await restore(owner);
    await checkSource(false);
    await click('#content [data-map]');
    const site=ui('#map [data-trial-site="20"]');
    await site.waitFor();
    assert.equal(await ui('#map .gm-rows [data-op]').filter({hasText:'创建会话'}).count(),0);
    await site.click();
    await checkSource(false);
    await follow(owner);

    await click('nav [data-view=live]');
    const frame=page.frameLocator('#projectArea iframe');
    await frame.locator('#resumeLive').click();
    await frame.locator('#signIn').click();
    await ui('#path [title="创建会话"]').waitFor();
    const actual=await selected();
    assert.notEqual(actual,owner);
    await save();
    await restore(owner);
    await checkSource(true);
    await direct.click();
    assert.equal(await selected(),actual);
    assert.equal(await ui('#inspect h1').innerText(),'创建会话');
    await click('#inspect [data-file]');
    await checkSource(true);
    await follow(owner);
    assert.deepEqual(posts,['/api/studio/contrast','/api/studio/contrast','/api/login','/api/record']);
    assert.deepEqual(errors,[]);
    console.log('PASS 漫屿创建会话：副本与现场单列，保存重开、源码及图谱回查指向原实验');
  }finally{await context.close()}
}
