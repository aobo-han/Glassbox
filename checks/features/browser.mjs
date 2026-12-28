// Real browser, fresh profile, disposable project. Don't invoke the chat model.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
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
const origin='http://127.0.0.1:'+port;
const temp=await mkdtemp(join(tmpdir(),'glassbox-feature-check-'));
const files=[join(temp,'panel.js'),join(temp,'stock.js'),join(temp,'成绩统计.cpp'),join(temp,'score.hpp')];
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
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin&&(req.method()==='GET'||url.pathname==='/api/studio/features/test'))return route.continue();
    errors.push('意外请求：'+req.method()+' '+req.url());
    return route.abort();
  });
  const locate=selector=>page.locator(selector);
  const view=id=>locate('#gr-nav [data-view="'+id+'"]').click();
  const row=key=>locate('#gr-tree [data-item="'+key+'"]');
  const question=locate('#gr-question');
  const practice=locate('#gr-practice'),preview=locate('#gr-prompt');
  // Keep probe text off the user's clipboard and simulate a denied write on mobile.
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){
      if(window.blockCopy)throw new DOMException('拒绝访问','NotAllowedError');
      window.copied=text;
    }}});
  });
  const fits=async selector=>{
    const width=await locate(selector).evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(width<=1,selector+' 横向溢出 '+width+'px');
  };
  await page.goto(origin+'/#features=reading');
  await row('0.3').waitFor();
  assert.ok(await question.isVisible());
  assert.ok(await locate('#gr-main').isHidden());
  assert.match(await locate('#gr-context').innerText(),/拾页/);
  await question.fill('画架构图');
  await question.press('Enter');
  await locate('#gr-diagram .unit').filter({hasText:'update()'}).waitFor();
  await view('tree');
  await row('0.3').click();
  assert.match(await locate('#gr-context').innerText(),/本地读写/);
  const draft='画面没变，进度还会写入吗？';
  await question.fill(draft);
  await row('0.3.1').click();
  await locate('#gr-main').waitFor();
  assert.match(await locate('#gr-context').innerText(),/save/);
  const hot=await locate('#gr-editor .hot mark').allTextContents();
  assert.ok(hot.some(x=>x.includes('save(id, total)')));
  assert.ok(hot.some(x=>x.includes('localStorage.setItem')));
  assert.deepEqual(await locate('#gr-editor .file strong').allTextContents(),['main.js','lib/storage.js']);
  await locate('#gr-defense').click();
  await practice.waitFor();
  const prompt=await preview.inputValue();
  assert.ok(prompt.includes(draft)&&prompt.includes('localStorage.setItem'));
  assert.equal(await page.evaluate(()=>window.copied),undefined);
  const revised=prompt.replace(draft,'刷新后在哪里读到？');
  await preview.fill(revised);
  await locate('#gr-copy').click();
  await locate('#gr-copy-state').filter({hasText:'已复制'}).waitFor();
  assert.equal(await page.evaluate(()=>window.copied),revised);
  await page.keyboard.press('Escape');
  await practice.waitFor({state:'hidden'});
  assert.equal(await question.inputValue(),draft);
  console.log('PASS 练习使用当前范围和问题、仅复制审阅后的内容、Esc 返回保留草稿');
  for(const v of ['arch','threads','tree']){
    await view(v);
    assert.equal(await question.inputValue(),draft);
    assert.equal(await locate('#gr-nav [aria-pressed="true"]').getAttribute('data-view'),v);
  }
  assert.equal(await row('0.3.1').getAttribute('aria-pressed'),'true');
  console.log('PASS 根目录提问、逐层进入、跨文件联动、切图与返回保留草稿');

  await page.setViewportSize({width:390,height:844});
  await fits('#gr-tree');
  await row('0.3.1').click();
  await fits('#gr-editor');
  await fits('#gr-chat');
  await fits('dialog[aria-label="Glassbox 功能目录"]');
  await view('tree');
  await writeFile(files[0],"import {store as add} from './stock.js';\nwindow.__gbFileRan=true;\nbutton.addEventListener('click', () => add(2));");
  await writeFile(files[1],"export function store(n) {\n  localStorage.setItem('stock', String(n));\n}");
  await locate('#gr-add').click();
  const chooser=page.waitForEvent('filechooser');
  await locate('#gr-chooseFiles').click();
  await (await chooser).setFiles(files.slice(0,2));
  await row('0').filter({hasText:'panel.js:3'}).waitFor();
  assert.equal(await question.inputValue(),'');
  assert.ok(await locate('#gr-main').isHidden());
  await row('0.1').click();
  await row('0.1.0').filter({hasText:'store(n)'}).click();
  await locate('#gr-editor .file strong').filter({hasText:'stock.js'}).waitFor();
  assert.match(await locate('#gr-editor').innerText(),/localStorage\.setItem/);
  await fits('#gr-editor');
  assert.equal(await page.evaluate(()=>window.__gbFileRan),undefined);
  assert.deepEqual(errors,[]);
  console.log('PASS 390px 目录与阅读、选择真实本地文件、别名跨文件定位，无模型请求');

  await writeFile(files[2],'#include <iostream>\n#include "score.hpp"\nint main() {\n  int score = 82;\n  std::cout << passed(score);\n  return doubled(score);\n}');
  await writeFile(files[3],'inline bool passed(int n) {\n  return n >= 60;\n}\ninline int doubled(int n){ return n * 2; }');
  await locate('#gr-files').setInputFiles(files.slice(2));
  await row('0').filter({hasText:'成绩统计.cpp:3'}).waitFor();
  await row('0.1').filter({hasText:'passed'}).click();
  await row('0.1.0').filter({hasText:'成绩统计.cpp'}).click();
  assert.deepEqual(await locate('#gr-editor .file strong').allTextContents(),['成绩统计.cpp','score.hpp']);
  assert.deepEqual(await locate('#gr-editor .hot .ln').allTextContents(),['5','1']);
  await fits('#gr-editor');
  await page.evaluate(()=>{window.blockCopy=true});
  await locate('#gr-defense').click();
  await practice.waitFor();
  await fits('#gr-practice');
  const cpp=await preview.inputValue();
  assert.match(cpp,/std::cout << passed\(score\)/);
  assert.match(cpp,/return n >= 60/);
  assert.doesNotMatch(cpp,/localStorage|刷新后在哪里读到|return n \* 2/);
  await locate('#gr-copy').click();
  await locate('#gr-copy-state').filter({hasText:'手动复制'}).waitFor();
  assert.equal(await preview.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),cpp);
  await locate('#gr-practice-close').click();
  assert.ok(await practice.isHidden());
  assert.equal(await question.inputValue(),'');
  assert.deepEqual(errors,[]);
  console.log('PASS 390px C++ 跨文件定位调用与定义，空草稿可练习，切换后无旧源码，复制失败可手动复制');

  await page.setViewportSize({width:1366,height:900});
  await locate('#gr-project').selectOption('pool');
  await row('0').filter({hasText:'搜索'}).waitFor();
  await view('threads');
  await locate('#gr-cases').getByText('2 个线程＋锁',{exact:true}).click({timeout:30000});
  const selected=locate('#gr-cases [aria-pressed="true"]');
  const measurement=await selected.innerText();
  await locate('#gr-diagram .rail').getByText('export()',{exact:true}).click();
  assert.match(await locate('#gr-context').innerText(),/导出/);
  assert.equal(await selected.innerText(),measurement);
  await view('tree');
  await row('0').click();
  await view('threads');
  assert.equal(await selected.innerText(),measurement);
  assert.deepEqual(errors,[]);
  console.log('PASS 线程图跳转导出源码、目录切回搜索，保留同一次带锁实测');
}finally{
  try{await browser?.close()}finally{
    if(service.exitCode===null&&service.signalCode===null){
      const stopped=once(service,'exit');
      if(service.kill())await stopped;
    }
    for(const file of files)if(existsSync(file))await unlink(file);
    await rmdir(temp);
  }
}
