// Exercise the bundled webview and both sides of its message bridge offline.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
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
  const document={uri:{scheme:'file'},languageId:'cpp',fileName:'成绩.cpp',version:1,getText:()=>code};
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
  const bundle=readFileSync(new URL('../../plugins/vscode/out/extension.cjs',import.meta.url),'utf8');
  editor.revealRange=()=>{};
  document.lineCount=code.split('\n').length;
  document.lineAt=pos=>({range:{start:pos,end:pos}});
  runInNewContext(bundle,{module,Buffer,TextEncoder,TextDecoder,setTimeout,clearTimeout,require:id=>id==='vscode'?vscode:require(id)});
  module.exports.activate({subscriptions:[]});
  const webview={onDidReceiveMessage:fn=>{receive=fn},postMessage:msg=>page.evaluate(m=>postMessage(m,'*'),msg)};
  provider.resolveWebviewView({webview,visible:true,onDidChangeVisibility(){},onDidDispose(){}});
  await page.exposeFunction('sendToHost',msg=>receive(msg));
  await page.evaluate(()=>{window.acquireVsCodeApi=()=>({postMessage:window.sendToHost})});
  const theme=':root{--vscode-font-size:13px;--vscode-font-family:Segoe UI,sans-serif;--vscode-foreground:#282f30;--vscode-panel-border:#ddd;--vscode-descriptionForeground:#586169;--vscode-textLink-foreground:#005da9;--vscode-button-background:#0065ad;--vscode-button-foreground:#fff;--vscode-sideBar-background:white}';
  await page.setContent(webview.html.replace('</style>',theme+'</style>'));
  const get=id=>page.locator('#'+id);
  const snap=async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.GLASSBOX_SHOTS)await page.screenshot({path:join(process.env.GLASSBOX_SHOTS,'panel-'+name+'.png'),fullPage:true});
  };
  await get('steps').locator('button').first().waitFor();
  assert.equal(await get('title').textContent(),'passed');
  await snap('explain');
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
  await page.locator('[data-mode=practice]').click();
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
  await get('tutor').locator(':scope > summary').click();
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
  onChange({document,contentChanges:[{}]});
  await get('notice').filter({hasText:'源码已更新'}).waitFor();
  vscode.workspace.isTrusted=false;
  editor.selection={isEmpty:false,start:{line:3,character:2},end:{line:4,character:0}};
  await buttons.get('glassbox.explain')();
  await get('range').filter({hasText:'所选行'}).waitFor();
  assert.ok(await get('ask').isHidden());
  assert.match(await get('source').textContent(),/score >= 60/);
  assert.doesNotMatch(await get('source').textContent(),/score < 0|alert|return 0/);
  assert.deepEqual(errors,[]);
  console.log('PASS 光标跟随、调用返回、暂停与草稿恢复、窄侧栏、练习、取消发送、追问、改动失效与受限模式');
}finally{await browser.close()}
