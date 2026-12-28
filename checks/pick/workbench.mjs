import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyContexts} from './contexts.mjs';
import {verifySwitch} from './switch.mjs';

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
  const page=await browser.newPage({viewport:{width:1420,height:960}});
  page.setDefaultTimeout(6000);
  const errors=[];
  await page.route('**/*',route=>{
    const r=route.request();
    if(r.method()==='GET'&&new URL(r.url()).origin===origin)return route.continue();
    errors.push(r.method()+' '+r.url());
    return route.abort();
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});
  const ui=q=>page.locator(q);
  const watch=ui('#watchAction'),report=ui('#modal[open] #watchReport');
  const draft='未提交-PRIVATE-'+Date.now();
  const selected=async()=>Number(await ui('#path [aria-pressed=true]').getAttribute('data-step'))+1;
  const choose=n=>ui('#path [data-step="'+(n-1)+'"]').click();
  const nav=view=>ui('nav [data-view='+view+']').click();
  const records=ui('#history [data-load]');
  const appSource=readFileSync(join(root,'studio','app.js'),'utf8').split(/\r?\n/);
  async function arm(){
    assert.equal(await watch.innerText(),'观察工作台');
    await watch.click();
    await ui('#watchAction[aria-pressed=true]').waitFor();
    assert.equal(await watch.innerText(),'取消观察');
  }
  async function review(){
    await ui('#watchAction[data-ready=true]').waitFor();
    assert.equal(await watch.getAttribute('aria-pressed'),'false');
    await watch.click();
    await report.waitFor();
    assert(!(await report.innerHTML()).includes(draft));
    const summary=await report.locator('p').first().innerText();
    assert.match(summary,/同步/);
    assert.match(summary,/异步/);
    return summary;
  }
  async function sourceAt(label,pattern){
    const detail=report.locator('details').filter({hasText:label}).first();
    const header=detail.locator('summary');
    const matched=(await header.innerText()).match(/studio\/app\.js:(\d+)/);
    assert(matched,await header.innerText());
    const row=appSource[Number(matched[1])-1].trim();
    assert.match(row,pattern);
    await header.click();
    const target=detail.locator('.target code');
    await target.waitFor();
    assert.equal((await target.textContent()).trim(),row);
    await header.click();
  }
  await page.goto(origin);
  await ui('#path [aria-pressed=true]').waitFor();
  assert.match(await ui('#name').innerText(),/漫屿/);
  const runId=await ui('#runs').inputValue();
  const initialRuns=await ui('#runs option').allTextContents();
  await ui('#question').fill(draft);
  await arm();
  await page.keyboard.press('Escape');
  await choose(7);
  assert.equal(await selected(),7);
  assert.equal(await watch.getAttribute('aria-pressed'),'false');
  assert.notEqual(await watch.getAttribute('data-ready'),'true');

  // Navigate without changing the selected step. No observation is saved implicitly.
  await arm();
  await nav('history');
  await ui('#history').waitFor();
  assert.equal(await records.count(),0);
  assert.equal(await selected(),7);
  const navigation=await review();
  assert.match(navigation,/切换到探索记录/);
  assert.doesNotMatch(navigation,/从第.*步切到/);
  await sourceAt('展开探索记录',/hidden/);
  await ui('#discardGesture').click();
  assert.equal(await records.count(),0);
  await nav('live');

  // Read the actual before/after states independently of the observation report.
  const before=await selected();
  const oldDetails=await ui('#inspect').innerText();
  await arm();
  await choose(2);
  const after=await selected();
  assert.deepEqual([before,after],[7,2]);
  const details=await ui('#inspect').innerText();
  assert.notEqual(details,oldDetails);
  const title='从第 '+before+' 步切到第 '+after+' 步';
  const summary=await review();
  for(const part of [title,'步骤详情','执行路径','当前问题位置'])assert(summary.includes(part),summary);
  await sourceAt('一起更新的地方',/step\(\+d\.step\)/);
  await sourceAt('更新步骤详情',/inspect.*innerHTML/);
  await sourceAt('选中执行路径第 2 步',/aria-pressed/);
  await sourceAt('取消选中执行路径第 7 步',/aria-pressed/);
  await ui('#saveGesture').click();
  await report.waitFor({state:'hidden'});
  assert.equal(await ui('#question').inputValue(),draft);
  assert.equal(await ui('#runs').inputValue(),runId);
  assert.deepEqual(await ui('#runs option').allTextContents(),initialRuns);
  assert.equal(await ui('#inspect').innerText(),details);
  assert.equal(await selected(),after);

  // Check the persisted artifact, not just what the viewer chose to display.
  await page.reload();
  await ui('#path [aria-pressed=true]').waitFor();
  await nav('history');
  await records.first().waitFor();
  assert.equal(await records.count(),1);
  assert((await records.innerText()).includes(title));
  const download=page.waitForEvent('download');
  await ui('#history [data-export]').click();
  const file=await download;
  const raw=readFileSync(await file.path(),'utf8');
  assert(!raw.includes(draft));
  const saved=JSON.parse(raw);
  assert.equal(saved.run.summary,summary);
  assert.equal(saved.run.action,'gesture');
  const {file:caller,line,areas}=saved.run.shared;
  assert.equal(caller,'studio/app.js');
  assert.match(appSource[line-1],/step\(\+d\.step\)/);
  assert(areas.includes('步骤详情')&&areas.includes('当前问题位置'));
  for(const area of areas)assert(saved.run.steps.some(step=>step.values.区域===area&&
    step.via?.some(v=>v.file===caller&&v.line===line)));
  assert.equal(saved.project.id,'self');
  await records.click();
  await ui('[data-self-summary]').waitFor();
  assert.equal(await ui('[data-self-summary]').innerText(),summary);
  assert.equal(await ui('#path [data-step]').count(),saved.run.steps.length);
  await choose(saved.run.steps.findIndex(s=>s.values.区域==='步骤详情')+1);
  await ui('#inspect [data-file]').filter({hasText:'多处更新'}).click();
  assert.equal(await ui('#editor .target').getAttribute('data-line'),String(line));
  await ui('#dismiss').click();
  const restored=await ui('#runs').inputValue();
  await ui('#refresh').click();
  assert.match(await ui('#toast').innerText(),/真实点击/);
  assert.equal(await ui('#runs').inputValue(),restored);
  assert.equal(await ui('[data-self-summary]').innerText(),summary);
  assert.deepEqual(errors,[]);
  console.log('PASS 工作台点击实录：取消、导航、漫屿 '+title+'、源码行、草稿隔离、显式保存与恢复；仅本机 GET');
  await verifyContexts(browser,origin);
  await verifySwitch(browser,origin);
}finally{
  try{await browser?.close()}finally{
    if(service.exitCode===null&&service.signalCode===null){
      const stopped=once(service,'exit');
      if(service.kill())await stopped;
    }
  }
}
