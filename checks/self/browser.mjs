// Start an independent workbench with an empty browser profile. No model calls.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const root=fileURLToPath(new URL('../../',import.meta.url));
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
  const errors=[],posts=[],manyu=[];
  const endpoint=origin+'/api/studio/self/run';
  const intercept=route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    if(req.method()==='POST'&&req.url()===endpoint){
      posts.push(req.postDataJSON());return route.continue();
    }
    if(req.method()==='POST'&&[origin+'/api/record',origin+'/api/studio/contrast'].includes(req.url())){
      manyu.push(new URL(req.url()).pathname);return route.continue();
    }
    errors.push('意外请求：'+req.method()+' '+req.url());
    return route.abort();
  };
  async function freshPage(){
    const p=await browser.newPage({viewport:{width:1440,height:960}});
    p.setDefaultTimeout(10000);
    await p.route('**/*',intercept);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});
    return p;
  }
  let page=await freshPage();
  const locate=s=>page.locator(s);
  const view=id=>locate('nav [data-view='+id+']').click();
  const shot=name=>page.screenshot({path:join(root,'reports','self-'+name+'.png'),fullPage:true});
  const action=id=>'[data-self-action="'+id+'"]';
  async function run(selector){
    const count=posts.length;
    const response=page.waitForResponse(endpoint,{timeout:45000});
    await locate(selector).click();
    const res=await response,data=await res.json();
    assert.equal(res.status(),200,data.error);
    assert.equal(posts.length,count+1);
    return data;
  }
  async function observe(id){
    const data=await run(action(id));
    assert.equal(data.action,id);
    assert.deepEqual(posts.at(-1),{action:id,version:project.version});
    await locate(action(id)+'[aria-current=true]').waitFor();
    assert.equal(await locate('[data-self-summary]').textContent(),data.summary);
    assert.equal(await locate('#path .node').count(),data.steps.length);
    return data;
  }
  let checked=0;
  async function inspectSteps(data){
    for(const [i,step] of data.steps.entries()){
      await locate('#path [data-step="'+i+'"]').click();
      assert.equal(await locate('#inspect h1').textContent(),step.title);
      assert.equal(await locate('#inspect .target').getAttribute('data-line'),String(step.line));
      assert((await locate('#inspect .codelabel').textContent()).includes(step.file));
      assert.equal(await locate('#inspect .target code').textContent(),project.sources[step.file].split('\n')[step.line-1]);
      assert((await locate('[data-self-step] strong').textContent()).includes(step.title));
      checked++;
    }
  }
  await page.goto(origin);
  await locate('#projectArea iframe').waitFor();
  const account=page.frameLocator('#projectArea iframe').locator('#account');
  await account.fill('draft');
  await locate('#question').fill('这一步读到了什么？');
  const before=await locate('#projectArea').boundingBox();
  const selected='#path [aria-pressed=true]';
  const step=await locate(selected).getAttribute('data-step');
  await locate('#toggleDetails').click();
  assert((await locate('#projectArea').boundingBox()).width>before.width);
  await locate('#expand').click();
  assert.equal((await locate('#stage').boundingBox()).width,1440);
  await page.keyboard.press('Escape');
  assert(await locate('#detailsPanel').isHidden());
  await locate('#toggleDetails').click();
  assert.equal(await account.inputValue(),'draft');
  assert.equal(await locate('#question').inputValue(),'这一步读到了什么？');
  assert.equal(await locate(selected).getAttribute('data-step'),step);
  await locate('#question').focus();
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{
    const path=document.querySelector('#path').getBoundingClientRect();
    const node=document.querySelector('#path [aria-pressed=true]').getBoundingClientRect();
    return node.width>0&&node.left>=path.left-1&&node.right<=path.right+1;
  });
  assert(await locate('#ask').evaluate(b=>b.getBoundingClientRect().top>=0&&b.getBoundingClientRect().bottom<=innerHeight));
  await page.setViewportSize({width:1440,height:960});
  console.log('PASS 收起详情与放大还原保留作品输入、提问草稿、回放位置，390px 可见选中步骤和提问入口');
  assert.equal(await locate('#stageState').textContent(),'作品现场');
  await locate('#next').click();
  await locate('#stageState[data-replay]').waitFor();
  assert.equal(await locate('#stageState').textContent(),'回放画面');
  assert.match(await locate('#liveName').textContent(),/回到现场/);
  await page.frameLocator('#projectArea iframe').locator('#resumeLive').click();
  await locate('#stageState:not([data-replay])').waitFor();
  assert.equal(await account.inputValue(),'draft');
  await locate('[data-mode=chat]').click();
  await locate('[data-hint="0"]').click();
  assert((await locate('#question').inputValue()).startsWith('这一步读到了什么？'));
  console.log('PASS 回放与可操作画面提示同步，回到现场及使用追问示例时保留草稿');
  await locate('#project').click();
  const catalog=page.waitForResponse(origin+'/api/studio/self');
  await locate('[data-project=self]').click();
  const project=await (await catalog).json();
  await locate(action('contrast')).waitFor();
  assert.equal(new URL(page.url()).hash,'#self');
  assert.equal(posts.length,0);
  assert(await locate('#save').isDisabled());
  for(const id of ['contrast','inquiry','prediction'])await inspectSteps(await observe(id));
  assert.equal(posts.length,3);
  console.log('PASS 菜单进入、3 个主动操作、'+checked+' 个步骤的文件/行号/源码联动');
  await locate('#path [data-step="2"]').click();
  await shot('studio');
  await view('trace');
  await locate('#trace .event').last().click();
  assert.equal(await locate('#path [aria-pressed=true]').getAttribute('data-step'),String(await locate('#path .node').count()-1));
  await view('map');
  await locate('.gm-source').click();
  assert(await locate('#editor .target code').textContent());
  await locate('#dismiss').click();
  await view('lab');
  await locate('#option').selectOption('reverse');
  assert(await locate('#test').isDisabled());
  await locate('[data-predict=change]').click();
  assert.equal(posts.length,3);
  const comparison=await run('#test');
  assert.equal(posts.at(-1).optionId,'reverse');
  assert.deepEqual([comparison.before,comparison.after],['支持','冲突']);
  await locate('.verdict').waitFor();
  assert.equal(await locate('.verdict').innerText(),'支持');
  assert.deepEqual(await locate('.paired strong').allTextContents(),['支持','冲突']);
  await shot('experiment');
  await locate('#save').click();
  await locate('#toast').filter({hasText:'已保存'}).waitFor();
  await page.reload();
  await locate(action('prediction')).waitFor();
  assert.equal(await locate('#path .node').count(),0);
  await view('history');
  await locate('[data-load]').click();
  await locate(action('prediction')+'[aria-current=true]').waitFor();
  await view('lab');
  assert.deepEqual(await locate('.paired strong').allTextContents(),['支持','冲突']);
  await locate('[data-askresult]').click();
  await locate('#ask').click();
  await locate('#confirm').waitFor();
  assert.match(await locate('#modalTitle').innerText(),/允许.*Codex/);
  await locate('#dismiss').click();
  assert.equal(posts.length,4);
  console.log('PASS 数据流、关系图、只改预测、保存恢复无需重跑、提问前确认');

  // Start from a fresh document, not a hash change in the previous workbench.
  await page.goto('about:blank');
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/#self=1');
  await locate(action('inquiry')).waitFor();
  assert.equal(posts.length,4);
  await observe('inquiry');
  await locate('#path .node').last().click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert(await locate('#projectArea').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(posts.length,5);
  assert.deepEqual(errors,[]);
  assert.deepEqual(manyu,[]);
  await shot('mobile');
  console.log('PASS 390px 窄屏，5 次主动运行，无额外请求或页面异常');

  // Follow the user's own blank submission through to the opposite verdict.
  // A real /api/login or a model request would be blocked and fail this test.
  await page.goto('about:blank');
  await page.setViewportSize({width:1440,height:960});
  await page.goto(origin);
  const child=page.frameLocator('#projectArea iframe');
  await child.locator('#signIn').waitFor();
  if(await child.locator('#resumeLive').isVisible())await child.locator('#resumeLive').click();
  await child.locator('#passcode').fill('');
  const record=page.waitForResponse(origin+'/api/record');
  await child.locator('#signIn').click();
  const {runId}=await (await record).json();
  await page.waitForFunction(()=>document.querySelectorAll('#path .node').length===3);
  await view('lab');
  const from={id:runId,optionId:'passcode/different/sent',expected:'same'};
  assert.equal(await locate('#option').inputValue(),from.optionId);
  await locate('[data-predict=same]').click();
  await locate('#test').click();
  await locate('[data-explain-verdict]').waitFor();
  assert.equal(await locate('.verdict').innerText(),'冲突');
  const trace=await run('[data-explain-verdict]');
  assert.deepEqual(trace.from,from);
  assert.equal(trace.steps[0].values.步骤数,3);
  await locate('[data-self-summary]').waitFor();
  assert.equal(new URL(page.url()).hash,'#self');
  assert.match(await locate('[data-self-summary]').innerText(),/发送登录请求.*冲突/);
  await shot('from-login');
  await view('lab');
  await locate('#option').selectOption('reverse');
  await locate('[data-predict=change]').click();
  const reversed=await run('#test');
  assert.deepEqual(posts.at(-1).from,from);
  assert.deepEqual([reversed.before,reversed.after],['冲突','支持']);
  await locate('.verdict').waitFor();
  assert.deepEqual(await locate('.paired strong').allTextContents(),['冲突','支持']);
  assert.deepEqual(manyu,['/api/record','/api/studio/contrast']);
  assert.deepEqual(errors,[]);
  console.log('PASS 从本人操作的 3 步漫屿记录拆解判定，反转预测「冲突 → 支持」，未发送登录或模型请求');

  // A separate browser profile establishes the real workbench behaviour before
  // running any self-observation. Do not infer persistence from a success toast.
  await page.close();
  page=await freshPage();
  await page.goto(origin);
  const chooseStep=n=>locate('#path [data-step="'+(n-1)+'"]').click();
  const position=async()=>1+Number(await locate('#path [aria-pressed=true]').getAttribute('data-step'));
  const savedToast=locate('#toast').filter({hasText:'已保存'});
  await chooseStep(2);
  const original=await locate('#runs').inputValue();
  await locate('#save').click();
  await savedToast.waitFor();
  await chooseStep(8);
  await savedToast.waitFor({state:'hidden'});
  await locate('#save').click();
  await savedToast.waitFor();
  await chooseStep(3);
  assert.equal(await position(),3);
  async function reopenSaved(){
    await page.goto('about:blank');
    await page.goto(origin);
    // The sample defaults to step 6, distinct from all three positions above.
    await locate('#path [data-step="5"][aria-pressed=true]').waitFor();
    await view('history');
    await locate('[data-load]').first().waitFor();
    assert.equal(await locate('[data-load]').count(),1);
    await locate('[data-load]').click();
    await locate('#toast').filter({hasText:'已恢复保存'}).waitFor();
    assert.equal(await locate('#runs').inputValue(),original);
    assert.equal(await position(),8);
  }
  await reopenSaved();
  console.log('PASS 同一操作保存第 2、8 步，停在第 3 步不保存；重开只见 1 条，恢复到第 8 步');
  const previous=posts.length;
  await page.goto(origin+'/#self');
  await locate(action('storage')).waitFor();
  const storage=await observe('storage');
  await inspectSteps(storage);
  await shot('storage');
  await view('lab');
  for(const [id,before,after] of [['skip',6,2],['fork',1,2]]){
    await locate('#change').selectOption(id);
    assert.equal(await locate('#option').inputValue(),id);
    await locate('[data-predict=change]').click();
    const comparison=await run('#test');
    assert.equal(posts.at(-1).optionId,id);
    assert.equal(comparison.faithful,true);
    assert.deepEqual([comparison.before,comparison.after],[before,after]);
    const latest=locate('#results .result').first();
    await latest.locator('.paired strong').first().filter({hasText:String(before)}).waitFor();
    assert.equal(await latest.locator('.verdict').innerText(),'支持');
    assert.deepEqual(await latest.locator('.paired strong').allTextContents(),[String(before),String(after)]);
  }
  await reopenSaved();
  assert.equal(posts.length,previous+3);
  assert.deepEqual(manyu,['/api/record','/api/studio/contrast']);
  assert.deepEqual(errors,[]);
  console.log('PASS 保存机制 '+storage.steps.length+' 处源码联动，跳过第二次保存 6 → 2，另存记录 1 → 2，原记录未受影响');
}finally{
  try{await browser?.close()}finally{
    if(service.exitCode===null&&service.signalCode===null){
      const stopped=once(service,'exit');
      if(service.kill())await stopped;
    }
  }
}
