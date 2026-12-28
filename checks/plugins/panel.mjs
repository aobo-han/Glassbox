// Exercise the bundled webview and both sides of its message bridge offline.
import assert from 'node:assert/strict';
import {existsSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
try{
  const page=await browser.newPage({viewport:{width:286,height:740},offline:true});
  const errors=[],requests=[];
  page.setDefaultTimeout(4500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>errors.push(r.url()));
  const code=[
    'int passed(int score) {',
    '  const char* note = "<script>alert(1)</script>";',
    '  if (score < 0) return -1;',
    '  if (score >= 60) return 1;',
    '  return 0;',
    '}',
    'int main() {',
    '  return passed(59);',
    '}'
  ].join('\n');
  const document={uri:{scheme:'file',fsPath:'成绩.cpp'},languageId:'cpp',fileName:'成绩.cpp',version:1,getText:()=>code};
  const editor={document,selection:{isEmpty:true,start:{line:2,character:2},end:{line:2,character:2}}};
  let onChange,provider,receive,copied,choose=false,move;
  const buttons=new Map();
  const model={
    name:'离线测试',vendor:'test',maxInputTokens:9999,countTokens:async msg=>msg.length,
    async sendRequest(messages){
      requests.push(messages);
      return {text:['结合第 3 行，','<img src=x> 只是纯文本。']};
    }
  };
  const vscode={
    window:{
      activeTextEditor:editor,registerWebviewViewProvider:(_,p)=>{provider=p},
      onDidChangeActiveTextEditor(){},onDidChangeTextEditorSelection(fn){move=fn},
      showTextDocument:async()=>editor,
      showQuickPick:async items=>choose?items[0]:undefined,showWarningMessage:msg=>errors.push(msg)
    },
    Position:class{constructor(line,character){this.line=line;this.character=character}},
    Selection:class{
      constructor(a,b){
        this.start=this.end=typeof a==='number'?{line:a,character:b}:a;
        this.isEmpty=true;
      }
    },
    TextEditorRevealType:{InCenterIfOutsideViewport:0},
    workspace:{isTrusted:true,getWorkspaceFolder:()=>null,onDidChangeTextDocument:fn=>{onChange=fn},
      openTextDocument:async()=>document,
      createFileSystemWatcher:()=>({onDidChange(){},onDidDelete(){},onDidCreate(){}})},
    commands:{registerCommand:(id,fn)=>buttons.set(id,fn),executeCommand:async()=>{}},
    lm:{selectChatModels:async()=>[model]},LanguageModelChatMessage:{User:t=>t,Assistant:t=>t},
    CancellationTokenSource:class{cancel(){} dispose(){}},
    env:{clipboard:{writeText:async t=>{copied=t}}}
  };
  const require=createRequire(import.meta.url),module={exports:{}};
  const extensionPath=fileURLToPath(new URL('../../plugins/vscode',import.meta.url));
  const bundle=readFileSync(join(extensionPath,'out/extension.cjs'),'utf8');
  editor.revealRange=()=>{};
  document.lineCount=code.split('\n').length;
  document.lineAt=pos=>({range:{start:pos,end:pos}});
  runInNewContext(bundle,{module,Buffer,TextEncoder,TextDecoder,setTimeout,clearTimeout,require:id=>id==='vscode'?vscode:require(id)});
  module.exports.activate({subscriptions:[],extensionPath});
  const webview={onDidReceiveMessage:fn=>{receive=fn},postMessage:msg=>page.evaluate(m=>postMessage(m,'*'),msg)};
  let disposeView;
  provider.resolveWebviewView({webview,visible:true,onDidChangeVisibility(){},onDidDispose(fn){disposeView=fn}});
  // Use deterministic packets for running projects, then cross the real
  // extension/worker bridge for local saves and cancelled confirmations.
  let catalogMessages;
  await page.exposeFunction('sendToHost',msg=>catalogMessages?catalogMessages.push(msg):receive(msg));
  await page.evaluate(()=>{window.acquireVsCodeApi=()=>({postMessage:window.sendToHost})});
  const theme=`
    :root{--vscode-font-size:13px;--vscode-font-family:Segoe UI,sans-serif}
    .vscode-dark{--vscode-sideBar-background:#181818;--vscode-list-inactiveSelectionBackground:#37373d;--vscode-foreground:#ccc;--vscode-panel-border:#2b2b2b;--vscode-descriptionForeground:#9d9d9d;--vscode-textLink-foreground:#4daafc;--vscode-button-background:#0078d4;--vscode-button-foreground:#fff;--vscode-input-background:#313131}
    .vscode-light{--vscode-sideBar-background:#f3f3f3;--vscode-list-inactiveSelectionBackground:#e4e6f1;--vscode-foreground:#282f30;--vscode-panel-border:#ddd;--vscode-descriptionForeground:#586169;--vscode-textLink-foreground:#005da9;--vscode-button-background:#0065ad;--vscode-button-foreground:#fff;--vscode-input-background:#fafafa}
    .vscode-high-contrast{--vscode-sideBar-background:#000;--vscode-input-background:#000;--vscode-foreground:#fff;--vscode-contrastBorder:#6fc3df;--vscode-contrastActiveBorder:#f38518}
  `;
  await page.setContent(webview.html.replace('</style>',theme+'</style>').replace('<body>','<body class="vscode-dark">'));
  const get=id=>page.locator('#'+id);
  const snap=async name=>{
    const layout=await page.evaluate(()=>{
      const composer=document.querySelector('#follow').getBoundingClientRect();
      return ['body','#content','#tutor'].every(s=>{
        const el=document.querySelector(s);
        return el.scrollWidth<=el.clientWidth;
      })&&composer.height>0&&composer.top>0&&composer.bottom<=innerHeight;
    });
    assert.ok(layout,'Narrow view clipped the composer or overflowed: '+name);
    if(process.env.GLASSBOX_SHOTS)await page.screenshot({path:join(process.env.GLASSBOX_SHOTS,'panel-'+name+'.png'),fullPage:true});
  };
  const themes=async name=>{
    for(const [kind,bg] of [['dark','rgb(24, 24, 24)'],['light','rgb(243, 243, 243)'],['high-contrast','rgb(0, 0, 0)']]){
      await page.evaluate(kind=>{document.body.className='vscode-'+kind},kind);
      assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),bg);
      await snap(kind==='dark'?name:name+'-'+kind);
    }
    await page.evaluate(()=>{document.body.className='vscode-dark'});
  };
  await get('steps').locator('button').first().waitFor();
  assert.equal(await get('title').textContent(),'passed');
  await themes('explain');
  await get('functions').locator('summary').click();
  await get('fnSearch').fill('main');
  await get('fnList').locator('button').filter({hasText:'main'}).waitFor();
  await get('functions').locator('summary').click();
  const cursor=line=>{
    editor.selection={isEmpty:true,start:{line:line-1,character:2},end:{line:line-1,character:2}};
    move({textEditor:editor});
  };
  await get('track').check();
  cursor(4);cursor(7);cursor(8);
  await get('title').filter({hasText:'main'}).waitFor();
  assert.match(await get('steps').locator('[aria-current=location]').textContent(),/passed\(59\)/);
  await get('back').click();
  await get('title').filter({hasText:'passed'}).waitFor();
  assert.equal(editor.selection.start.line,2);
  assert.ok(await get('back').isHidden());
  assert.equal(requests.length,0);
  cursor(7);
  await get('title').filter({hasText:'main'}).waitFor();
  await get('steps').locator('.link').click();
  await get('title').filter({hasText:'passed'}).waitFor();
  await get('back').click();
  await get('title').filter({hasText:'main'}).waitFor();
  assert.equal(editor.selection.start.line,7,'Return goes to the call, not just the function header');
  await get('back').click();
  await get('title').filter({hasText:'passed'}).waitFor();
  await get('study').locator('summary').click();
  await get('reveal').click();
  assert.ok(await get('hint').isVisible());
  await get('draft').fill('负数提前退出。');
  await get('paused').waitFor();
  cursor(8);
  await page.waitForTimeout(420);
  assert.equal(await get('title').textContent(),'passed');
  await buttons.get('glassbox.explain')();
  await get('title').filter({hasText:'main'}).waitFor();
  await get('back').click();
  await get('draft').waitFor();
  assert.equal(await get('draft').inputValue(),'负数提前退出。');
  assert.ok(await get('hint').isVisible());
  await get('track').uncheck();
  await snap('practice');
  await get('previewTitle').click();
  assert.ok(await get('source').isVisible());
  await page.setViewportSize({width:224,height:380});
  await snap('preview-narrow');
  await page.setViewportSize({width:286,height:740});
  await get('previewTitle').click();
  await get('copy').click();
  await get('progress').filter({hasText:'已复制'}).waitFor();
  assert.doesNotMatch(copied,/负数提前退出/);
  await get('include').check();
  await get('ask').click();
  await get('progress').filter({hasText:'取消'}).waitFor();
  assert.equal(requests.length,0);
  choose=true;
  await get('ask').click();
  await get('answer').filter({hasText:'只是纯文本'}).waitFor();
  assert.equal(await page.locator('img').count(),0);
  assert.match(requests[0].at(-1),/负数提前退出/);
  await get('follow').fill('那 60 呢？');
  await get('ask').click();
  await get('asked').filter({hasText:'那 60 呢'}).waitFor();
  assert.equal(requests[1].at(-1),'那 60 呢？');
  assert.match(requests[1][1],/负数提前退出/);
  await page.locator('[data-mode=recap]').click();
  assert.ok(await get('minute').isVisible());
  await page.locator('[data-mode=practice]').click();
  await get('follow').fill('这个判断会改变什么？');
  await get('include').check();
  onChange({document,contentChanges:[{}]});
  await get('notice').filter({hasText:'源码已更新'}).waitFor();
  await buttons.get('glassbox.refresh')();
  await get('draft').waitFor();
  assert.equal(await get('draft').inputValue(),'负数提前退出。');
  assert.equal(await get('follow').inputValue(),'这个判断会改变什么？');
  assert.ok(!await get('include').isChecked());
  assert.ok(await get('answer').isHidden());
  vscode.workspace.isTrusted=false;
  editor.selection={isEmpty:false,start:{line:3,character:2},end:{line:4,character:0}};
  await buttons.get('glassbox.explain')();
  await get('range').filter({hasText:'所选行'}).waitFor();
  assert.equal(await get('follow').inputValue(),'');
  assert.ok(await get('ask').isHidden());
  assert.match(await get('source').textContent(),/score >= 60/);
  assert.doesNotMatch(await get('source').textContent(),/score < 0|alert|return 0/);

  catalogMessages=[];
  const plan={kind:'native',file:'main.cpp',description:'在临时副本中编译 main.cpp，比较两次的标准输出、错误输出和退出码。',
    experiments:[{kind:'boundary',id:'score',label:'及格条件 · 59 与 60',description:'grade.hpp:3 验证 score >= 60',file:'grade.hpp',line:3,inputs:['59','60']}]};
  const site={file:'grade.hpp',focus:3,column:4,label:'及格条件',code:'if (score >= 60) return 1;'};
  const feature={name:'grade',id:'native:grade',entry:'grade.hpp:1',groups:[
    {name:'函数定义',items:[{...site,focus:1,label:'grade()',code:'int grade(int score) {'}]},
    {name:'分支与循环',items:[site]}
  ]};
  const base={name:'成绩查询',version:'v1',total:3,query:'',offset:0,plan,entries:[
    {name:'main',id:'native:main',entry:'main.cpp:1'},feature,{name:'printResult',id:'native:print',entry:'result.cpp:12'}
  ]};
  let serial=300;
  const show=async params=>{
    await page.evaluate(m=>window.dispatchEvent(new MessageEvent('message',{data:m})),{
      type:'show',projectKey:'成绩查询',canBrowse:true,trusted:true,trail:[],serial:++serial,
      back:params.feature?'功能目录':undefined,catalog:{...base,...params}});
    await get('catalog').waitFor();
  };
  const expectMessage=async (type,extra={})=>{
    // Webview messages cross the browser process boundary asynchronously.
    for(let i=0;!catalogMessages.length&&i<20;i++)await page.waitForTimeout(10);
    const message=catalogMessages.shift();
    assert.equal(message?.type,type);
    assert.equal(message.serial,serial);
    for(const [key,value] of Object.entries(extra))assert.deepEqual(message[key],value);
  };
  await show({});
  await themes('catalog');
  await show({total:15});
  await get('nextPage').click();
  await expectMessage('catalog',{offset:12});
  await show({total:15,offset:12});
  await get('prev').click();
  await expectMessage('catalog',{offset:0});
  await get('search').fill('grade');
  await get('search').press('Enter');
  await expectMessage('catalog',{query:'grade'});
  await show({query:'grade',total:1,entries:[feature]});
  await get('features').locator('button').click();
  await expectMessage('catalog',{id:feature.id});
  await show({feature});
  await get('groups').locator('summary').last().click();
  await get('groups').locator('button').filter({hasText:'及格条件'}).click();
  await expectMessage('locate',{file:'grade.hpp',line:3,column:4});
  await get('relations').locator('summary').click();
  await page.waitForFunction(()=>document.querySelector('#structure').textContent.includes('正在查找'));
  await expectMessage('structure');
  const structure=[{from:'main',to:'grade',kind:'候选调用',file:'main.cpp',line:5,
    target:{file:'grade.hpp',line:1,column:2}}];
  await show({feature,structure});
  await get('structure').getByText('main → grade',{exact:false}).waitFor();
  await get('structure').locator('button').filter({hasText:'grade 的定义'}).click();
  await expectMessage('locate',{file:'grade.hpp',line:1,column:2});
  await show({feature,structure,position:{file:'grade.hpp',line:3}});
  assert.match(await get('groups').locator('[aria-current=location]').textContent(),/及格条件/);
  await get('follow').fill('谁用到了它？');
  await get('askLocal').click();
  await expectMessage('question',{question:'谁用到了它？'});
  const answer={text:'以下入口可能调用它。',sites:[{label:'main → grade',file:'main.cpp',line:5}]};
  await show({feature,structure,answer});
  await get('localAnswer').locator('button').waitFor();
  await snap('feature');
  await get('check').locator('summary').click();
  await get('trial').selectOption('score');
  assert.match(await get('trialInfo').textContent(),/grade.hpp:3/);
  assert.equal(await get('first').inputValue(),'59');
  assert.equal(await get('second').inputValue(),'60');
  await get('first').fill('58');
  await show({feature,position:{file:'grade.hpp',line:3}});
  assert.equal(await get('first').inputValue(),'58');
  await page.locator('input[value=change]').check();
  await get('verify').click();
  await expectMessage('verify',{prediction:'change',inputs:['58','60'],experiment:undefined});
  await show({feature,busy:true});
  assert.ok(await get('verify').isDisabled());
  assert.ok(await get('first').isDisabled());
  const result={text:'两次输出不同，符合预测。',sites:[],threads:['进程 1 · 主线程','进程 2 · 主线程']};
  await show({feature,result});
  await get('result').locator('summary').click();
  await get('result').getByText('进程 1 · 主线程').waitFor();
  await get('result').locator('li').last().scrollIntoViewIfNeeded();
  await snap('verify');
  await get('save').click();
  await expectMessage('save',{question:'谁用到了它？'});
  const saved={key:'new',title:'grade',stale:false,status:'同版记录',savedAt:'2026-01-01T06:08:00Z'};
  await show({saved,records:[saved]});
  await get('resume').click();
  await expectMessage('resume',{key:'new'});
  await show({feature,question:'上次的问题',answer,position:{file:'main.cpp',line:5}});
  await get('localAnswer').locator('button').waitFor();
  assert.equal(await get('follow').inputValue(),'上次的问题');
  await get('position').click();
  await expectMessage('locate',{file:'main.cpp',line:5});
  await get('clearPosition').click();
  await expectMessage('clearPosition');
  const write={label:'记录读写',file:'lib/storage.js',line:9,featureId:'js:save'};
  await show({feature,asked:'记录存在哪里？',position:{file:write.file,line:write.line},positionLabel:'save(entry)',
    answer:{text:'在这里写入。',sites:[write]}});
  await get('localAnswer').locator('h3').filter({hasText:'记录存在哪里'}).waitFor();
  assert.match(await get('position').textContent(),/save\(entry\).*lib\/storage.js:9/);
  await get('localAnswer').locator('button').click();
  await expectMessage('locate',{file:write.file,line:write.line,featureId:write.featureId});
  await show({feature,result:{text:'只有一项相关测试。',sites:[write],threads:[],
    others:[{file:'other.test.mjs',line:5,label:'其他操作'}]}});
  assert.ok(await get('result').getByText('其他操作',{exact:false}).isHidden());
  await get('result').locator('summary').filter({hasText:'其他测试'}).click();
  await get('result').locator('button').filter({hasText:'其他操作'}).click();
  await expectMessage('locate',{file:'other.test.mjs',line:5});
  await get('back').click();
  await expectMessage('back');
  const old={...saved,key:'old',historical:true,stale:true,status:'相关源码已变化 · 需复验',
    changedFiles:['grade.hpp'],hasResult:true,question:'负数时会怎样？'};
  const records=[{...saved,relatedKeys:['old']},old,{...saved,key:'unrelated',title:'print'}];
  await show({saved:records[0],records});
  await get('historyToggle').click();
  await get('relatedOnly').check();
  assert.equal(await get('historyList').locator('.entry').count(),2);
  assert.match(await get('relatedHint').textContent(),/不能证明行为相同/);
  await themes('history');
  await get('relatedOnly').uncheck();
  assert.equal(await get('historyList').locator('.entry').count(),3);
  await get('historySearch').fill('没有此项');
  assert.match(await get('historyList').textContent(),/没有匹配/);
  await get('historySearch').fill('负数');
  assert.equal(await get('historyList').locator('.entry').count(),1);
  await get('historyList').getByText(old.question,{exact:false}).click();
  await expectMessage('resume',{key:'old'});
  await show({saved,records,recordKey:'old',feature,question:old.question,
    review:{...old,previousText:'原输出 1 <img src=x> · grade.hpp:3'}});
  assert.ok(await get('history').isHidden());
  assert.match(await get('reviewChanges').textContent(),/grade\.hpp/);
  await get('previousReport').locator('summary').click();
  assert.match(await get('previousText').textContent(),/原输出 1/);
  assert.equal(await get('previousText').locator('button,img,a').count(),0);
  assert.ok(await get('scopeBar').isHidden());
  await get('prepareCheck').click();
  assert.ok(await get('verify').isVisible());
  assert.equal(await get('first').inputValue(),'');
  assert.equal(catalogMessages.length,0,'Opening old evidence or a recheck form must not execute code');
  await show({saved,records,recordKey:'unchanged',review:{...old,stale:false,changedFiles:[],
    status:'引用文件未变 · 历史记录'},result:{...result,sites:[write]}});
  assert.match(await get('result').textContent(),/旧版结果/);
  await get('result').locator('button').filter({hasText:'记录读写'}).click();
  await expectMessage('locate',{file:write.file,line:write.line});
  await get('historyToggle').click();
  await get('historyList').getByRole('button',{name:/删除记录.*负数/}).click();
  await expectMessage('forget',{key:'old'});
  await get('forget').click();
  await expectMessage('forget',{all:true});
  await show({version:'v2',plan:{kind:'node',description:'运行 node:test'}});
  await get('check').locator('summary').click();
  await get('prediction').fill('空值会被拒绝');
  await get('verify').click();
  await expectMessage('verify',{prediction:'空值会被拒绝',inputs:[]});
  const action={id:'jsx:toggle',entry:'Toggle.tsx:3',observable:true,name:'展开详情',groups:[]};
  const observe={kind:'browser',action:action.name,description:'自动点击「展开详情」，观察实际调用和页面变化。'};
  await show({entries:[action],total:1});
  assert.match(await get('features').textContent(),/可观察/);
  await show({feature:action,plan:observe});
  assert.equal(await get('checkTitle').textContent(),'观察实际运行');
  await get('checkTitle').click();
  assert.equal(await get('plan').textContent(),observe.description);
  assert.equal(await get('prediction').inputValue(),'');
  await themes('observe');
  await get('verify').click();
  await expectMessage('verify',{prediction:'',inputs:[]});
  await show({feature:action,plan:observe,busy:true});
  assert.ok(await get('verify').isDisabled());
  await get('stopObservation').click();
  await expectMessage('stopObservation');
  await show({feature:action,plan:observe});
  await get('prediction').fill('会展开详情');
  await get('verify').click();
  await expectMessage('verify',{prediction:'会展开详情',inputs:[]});
  const toggle={label:'状态更新',file:'Toggle.tsx',line:6};
  await show({feature:action,plan:observe,result:{text:'显示了详情。',sites:[toggle]}});
  await get('result').locator('button').click();
  await expectMessage('locate',{file:toggle.file,line:toggle.line});
  assert.ok(await get('flowStart').isHidden());
  // In a project with tests, selecting a browser experiment replaces the
  // test scope. Its prediction is required, and it must remain cancellable.
  const reload={kind:'reload',id:'theme',label:'清除主题键',file:'theme.js',line:5,description:'刷新前只清除主题键。'};
  const withTests={kind:'node',description:'执行项目测试',experiments:[reload]};
  await show({feature:action,version:'v3',plan:withTests});
  await get('checkTitle').click();
  await get('trial').selectOption(reload.id);
  assert.ok(await get('plan').isHidden());
  assert.match(await get('trialInfo').textContent(),/刷新前只清除主题键/);
  await get('verify').click();
  assert.match(await get('predictionError').textContent(),/先写下你的预测/);
  assert.equal(catalogMessages.length,0);
  await get('prediction').fill('清除后会变亮');
  await get('verify').click();
  await expectMessage('verify',{prediction:'清除后会变亮',inputs:[],experiment:reload.id});
  await show({feature:action,version:'v3',plan:withTests,busy:true});
  assert.ok(await get('trial').isDisabled());
  await get('stopObservation').click();
  await expectMessage('stopObservation');
  const contrast={kind:'browser',experiment:{kind:'reload',id:reload.id},text:'清除后变亮。',sites:[]};
  await show({feature:action,version:'v3',plan:withTests,result:contrast,answer:{kind:'observation',text:'两组不同。',sites:[]},asked:'这次实际结果怎样？'});
  assert.match(await get('localAnswer').textContent(),/本次实测/);
  assert.match(await get('result').textContent(),/刷新对照记录/);
  assert.equal(await get('trial').inputValue(),reload.id);
  await themes('contrast');
  const flowPlan={description:'连续观察页面操作。'};
  const flow={page:'登录',actions:[{id:1,label:'刷新页面'},{id:4,label:'填写密码',input:true,secret:true}]};
  await show({flowPlan});
  await get('flowStart').click();
  await expectMessage('startFlow');
  await show({flowPlan,flow});
  assert.ok(await get('directory').isHidden());
  assert.ok(await get('home').isDisabled());
  await get('flowActions').getByText('填写密码').click();
  await expectMessage('stepFlow',{actionId:4});
  await show({flowPlan,flow,busy:true});
  assert.ok(await get('flowActions').getByText('刷新页面').isDisabled());
  await get('flowStop').click();
  await expectMessage('stopFlow');
  const run={kind:'flow',text:'POST /items 200\n刷新后读取到同一条记录。',sites:[write]};
  const actions=Array.from({length:35},(_,i)=>({id:i+1,label:'选择第 '+(i+1)+' 项'}));
  await show({flowPlan,flow:{page:'列表',actions},result:run});
  await get('flowSearch').fill('不存在');
  await get('flowEmpty').waitFor();
  await get('flowSearch').fill('第 33 项');
  assert.equal(await get('flowActions').locator('button:visible').count(),1);
  await get('flowActions').getByText('选择第 33 项').click();
  await expectMessage('stepFlow',{actionId:33});
  await show({flowPlan,flow:{page:'列表',actions},result:run,busy:true});
  const next={page:'列表 <img src=x>',actions:[{id:1,label:'刷新页面'},{id:5,label:'查看详情'}]};
  await show({flowPlan,flow:next,result:run});
  assert.ok(await get('flowSearch').isHidden());
  assert.equal(await get('flowPage').textContent(),next.page);
  assert.equal(await page.locator('img').count(),0);
  assert.ok(await get('flowActions').getByText('填写密码').isHidden());
  await themes('flow');
  await get('flowActions').getByText('刷新页面').click();
  await expectMessage('stepFlow',{actionId:1});
  await get('result').locator('button').click();
  await expectMessage('locate',{file:write.file,line:write.line});
  await get('flowStop').click();
  await expectMessage('stopFlow');
  await show({flowPlan,result:run});
  assert.ok(await get('flowLive').isHidden());
  assert.ok(await get('home').isEnabled());
  await get('result').getByText('连续观察记录').waitFor();
  await get('save').click();
  await expectMessage('save');
  await show({plan:{kind:'node',description:'运行 node:test'}});
  await get('checkTitle').click();
  await get('verify').click();
  assert.match(await get('predictionError').textContent(),/先写下你的预测/);
  assert.equal(catalogMessages.length,0);

  // Switch back to the real host and bundled worker in a disposable project.
  // Only verification *previews* are allowed. Confirm deletions separately.
  catalogMessages=undefined;
  using project=mkdtempDisposableSync(join(tmpdir(),'glassbox 记录 '));
  const root=project.path,source=join(root,'main.cpp');
  const prior=process.env.GLASSBOX_EXPLORATIONS_DIR;
  process.env.GLASSBOX_EXPLORATIONS_DIR=join(root,'.progress');
  writeFileSync(source,'int main(){return 0;}');
  writeFileSync(join(root,'index.html'),'<button id="keep">稍后读</button><script src="reading.js"></script>');
  writeFileSync(join(root,'reading.js'),[
    "document.querySelector('#keep').onclick=()=>localStorage.setItem('page','3');",
    "const restored=localStorage.getItem('page');"
  ].join('\n'));
  vscode.window.activeTextEditor=undefined;
  vscode.workspace.workspaceFolders=[{uri:{scheme:'file',fsPath:root}}];
  vscode.workspace.textDocuments=[];
  vscode.workspace.isTrusted=true;
  let allowDelete=false;
  const prompts=[];
  vscode.window.showWarningMessage=(prompt,options,action)=>{
    if(!options?.modal)errors.push(prompt);
    prompts.push(action);
    if(allowDelete&&['删除','清除全部'].includes(action))return action;
  };
  const clickModal=async(target,expected)=>{
    await target.click();
    for(let i=0;!prompts.length&&i<40;i++)await page.waitForTimeout(20);
    assert.equal(prompts.shift(),expected);
  };
  try{
    await buttons.get('glassbox.catalog')();
    await get('projectName').filter({hasText:'glassbox 记录'}).waitFor();
    await get('follow').fill('刚才读到第三页，为什么下次打开又是第一页？');
    await get('askLocal').click();
    await get('featureName').filter({hasText:'稍后读'}).waitFor();
    await get('localAnswer').locator('[data-location="reading.js:2"]').first().waitFor();
    assert.match(await get('localAnswer').textContent(),/可能.*稍后读/);
    await get('checkTitle').click();
    await get('trial').selectOption({index:1});
    await get('prediction').fill('清除后无法恢复页码');
    await clickModal(get('verify'),'运行对照');
    assert.equal(await get('result').textContent(),'');
    assert.equal(await get('prediction').inputValue(),'清除后无法恢复页码');
    await get('home').click();
    await get('features').locator('button').filter({hasText:'main.cpp'}).click();
    await get('featureName').filter({hasText:'main'}).waitFor();
    for(const [index,q] of ['第一条问题','第二条问题'].entries()){
      await get('follow').fill(q);
      await get('save').click();
      await get('historyToggle').filter({hasText:'· '+(index+1)}).waitFor();
    }
    writeFileSync(source,'\nint main(){return 1;}');
    await get('reload').click();
    await get('notice').filter({hasText:'源码已变化'}).waitFor();
    await get('historyToggle').click();
    const firstRecord=get('historyList').locator('.entry').filter({hasText:'第一条问题'});
    await firstRecord.click();
    await get('reviewChanges').filter({hasText:'main.cpp'}).waitFor();
    assert.equal(await get('follow').inputValue(),'第一条问题');
    assert.ok(await get('scopeBar').isHidden());
    assert.match(await get('entry').textContent(),/main\.cpp:2/);
    await get('prepareCheck').click();
    assert.equal(prompts.length,0);
    await page.locator('input[value=change]').check();
    await clickModal(get('verify'),'运行验证');
    assert.ok(await get('review').isVisible());
    await get('historyToggle').click();
    const remove=get('historyList').getByRole('button',{name:/删除记录.*第一条问题/});
    await clickModal(remove,'删除');
    await firstRecord.waitFor();
    allowDelete=true;
    await clickModal(remove,'删除');
    await get('historyToggle').filter({hasText:'· 1'}).waitFor();
    assert.equal(await firstRecord.count(),0);
    assert.ok(await get('review').isHidden());
    assert.match(await get('historyList').textContent(),/第二条问题/);
    await clickModal(get('forget'),'清除全部');
    await get('saved').waitFor({state:'hidden'});
    assert.equal(prompts.length,0);
  }finally{
    disposeView();
    if(prior===undefined)delete process.env.GLASSBOX_EXPLORATIONS_DIR;
    else process.env.GLASSBOX_EXPLORATIONS_DIR=prior;
  }
  assert.equal(requests.length,2,'Local evidence queries must not send model requests');
  assert.deepEqual(errors,[]);
  console.log('PASS 目录与查证、结构、边界输入与刷新对照、预测验证、自动观察与停止、连续观察与刷新、多条记录与局部复验、删除确认、深浅色与高对比窄侧栏、调用返回、改动后草稿恢复、模型与受限模式');
}finally{await browser.close()}
