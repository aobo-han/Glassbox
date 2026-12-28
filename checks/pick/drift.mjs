import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
try{
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:
      '<button id="pick">Pick</button><main style="height:360px"></main>'});
    if(path==='/studio/digest.js'||/^\/studio\/importer\/[\w-]+\.(?:html|js)$/.test(path))
      return route.fulfill({path:fileURLToPath(new URL('../..'+path,import.meta.url))});
    return route.abort();
  });
  await page.goto('http://127.0.0.1:43189/');
  await page.evaluate(async()=>{
    const {mount,fromFiles}=await import('/studio/importer/index.js');
    const html='<button id="run">Run</button><p>before</p><button id="edit">Edit</button><input><script src="./test.js"></script>';
    const js=[
      'const btn=document.querySelector("#run"),msg=document.querySelector("p"),classes=msg.classList;',
      'btn.addEventListener("click",()=>{',
      '  msg.textContent="clicked";',
      '  setTimeout(()=>classes.toggle("done"),25);',
      '});',
      'btn.addEventListener("blur",()=>{msg.firstChild.data="blurred"});',
      'const edit=document.querySelector("#edit"),field=document.querySelector("input");',
      'edit.addEventListener("click",()=>{field.value="typed"});',
      'edit.addEventListener("blur",()=>{field.value="saved"});'
    ].join('\n');
    const project=await fromFiles([new File([html],'index.html'),new File([js],'test.js')]);
    window.runs=[];window.invalid=[];
    window.box=mount(document.querySelector('main'),project,{onRun:r=>runs.push(r),onPickInvalid:m=>invalid.push(m)});
    await box.ready;
  });
  const work=page.frameLocator('iframe');
  await work.locator('#run').click();
  await page.waitForFunction(()=>runs.length===2);
  assert.equal(await work.locator('p').getAttribute('class'),'done');
  const lines=await page.evaluate(async point=>{
    const run=runs.at(-1),rect=box.pickSurface(run).getBoundingClientRect();
    const hit=await box.pick(run,(point.x+point.width/2-rect.x)/rect.width,(point.y+point.height/2-rect.y)/rect.height);
    return hit.indices.map(i=>run.steps[i].line);
  },await work.locator('p').boundingBox());
  assert.deepEqual(lines,[3,4]);
  assert.equal(await page.evaluate(()=>[runs[0],structuredClone(runs[1])].every(r=>box.pickSurface(r)===null)),true);
  async function leave(count){
    await page.locator('#pick').click();
    await page.waitForFunction(n=>invalid.filter(Boolean).length===n,count);
    assert.equal(await page.evaluate(()=>box.pickSurface(runs.at(-1))),null);
    await assert.rejects(page.evaluate(()=>box.pick(runs.at(-1),0.5,0.5)),/重新点选/);
  }
  await leave(1);
  assert.equal(await work.locator('p').innerText(),'blurred');
  await work.locator('#edit').click();
  await page.waitForFunction(()=>runs.length===3&&box.pickSurface(runs[2]));
  await leave(2);
  assert.equal(await work.locator('input').inputValue(),'saved');
  assert.equal(await page.evaluate(async()=>{
    await box.reload();
    return !box.pickSurface(runs[2])&&!!box.pickSurface(runs[3]);
  }),true);
  console.log('PASS cached classList, delayed update, old run, blur text & input drift, reload');
}finally{await browser.close()}
