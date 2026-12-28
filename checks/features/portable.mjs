import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

// Test the actual public archive in a clean project, not imports from the repo.
const root=fileURLToPath(new URL('../../',import.meta.url));
const zip=join(root,'dist','Glassbox-Defense.zip');
using temp=mkdtempDisposableSync(join(tmpdir(),'Glassbox 答辩 '));
const cwd=temp.path;
execFileSync(process.platform==='win32'?'python':'python3',['-m','zipfile','-e',zip,cwd],{windowsHide:true});
const main=join(cwd,'成绩.c');
writeFileSync(main,Buffer.concat([
  Buffer.from('#include <stdio.h>\r\nint main(void) {\r\n  int n;\r\n  if(scanf("%d",&n)!=1)return 1;\r\n  printf("'),
  Buffer.from('b3c9bca8','hex'), // 成绩 in GBK
  Buffer.from(':%d", adjust(n));\r\n  return 0;\r\n}')
]));
writeFileSync(join(cwd,'adjust.c'),'int adjust(int x) {\n  return x < 0 ? 0 : x;\n}');
writeFileSync(join(cwd,'other.cpp'),'int unrelated() {return 123;}');
mkdirSync(join(cwd,'build'));
writeFileSync(join(cwd,'build','ignored.c'),'int main() {}');
const read=(...args)=>execFileSync(process.execPath,['.agents/skills/glassbox/scripts/read.mjs',...args],
  {encoding:'utf8',cwd,windowsHide:true});
assert.match(read(),/main\s+\[native:.*\]\s+成绩.c:2/);
const related=read('main');
assert.match(related,/成绩:%d/);
assert.match(related,/adjust.c:1/);
assert.doesNotMatch(related,/unrelated|ignored|Glassbox 答辩/);
console.log('PASS 解压后直接执行 Skill，跨文件定位、GBK、中文路径和构建目录过滤');

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
try{
  const page=await browser.newPage({viewport:{width:1366,height:840},offline:true});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())});
  const get=id=>page.locator('#'+id);
  await page.goto(pathToFileURL(join(cwd,'Glassbox.html')).href);
  const snap=async name=>{
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(process.env.GLASSBOX_SHOTS)await page.screenshot({path:join(process.env.GLASSBOX_SHOTS,name+'.png'),fullPage:true});
  };
  await get('steps').getByText(/grade/).click();
  await snap('defense-desktop');
  await get('target').getByRole('button').click();
  assert.match(await get('code').innerText(),/score >= 60/);
  await get('list').getByText('main',{exact:true}).click();
  await get('whole').click();
  await page.getByRole('button',{name:'从第 2 行练习',exact:true}).click();
  await get('prepare').click();
  assert.match(await get('material').inputValue(),/范围：main.cpp:2/);
  await get('whole').click();
  assert.equal(await page.locator('.hot .ln').innerText(),'4');
  assert.ok(await get('handoff').isHidden());
  await get('folder').setInputFiles(cwd);
  await get('location').filter({hasText:'成绩.c:2'}).waitFor();
  await get('steps').getByText(/adjust/).click();
  assert.equal(await page.locator('.hot .ln').innerText(),'5');
  await get('question').fill('负数怎么办？');
  await get('prepare').click();
  const text=await get('material').inputValue();
  assert.match(text,/成绩:%d/);
  assert.match(text,/x < 0/);
  assert.match(text,/负数怎么办/);
  assert.doesNotMatch(text,/unrelated|score.hpp|ignored/);
  await page.setViewportSize({width:390,height:844});
  await snap('defense-mobile');
  await get('list').getByText('adjust',{exact:true}).click();
  assert.ok(await get('handoff').isHidden());
  assert.equal(await get('material').inputValue(),'');
  await get('files').setInputFiles(main);
  await get('info').filter({hasText:'1 个文件'}).waitFor();
  assert.equal(await get('question').inputValue(),'');
  assert.equal(await get('steps').getByText(/adjust/).count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS 断网双击、候选跳转、目录导入、材料范围、窄屏和项目切换');
}finally{await browser.close()}
