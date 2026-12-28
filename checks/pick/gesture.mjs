import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const shell=join(process.env.LOCALAPPDATA||'','ms-playwright','chromium_headless_shell-1217','chrome-headless-shell-win64','chrome-headless-shell.exe');
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXE||(existsSync(shell)?shell:undefined)});
const script=`
import {beginGesture} from './gesture.js';
import {other,bridge} from './excluded.js';
const sources={'studio/exercise.js':await (await fetch('/studio/exercise.js')).text()};
const node=document.querySelector('button'),title=document.querySelector('#topic');
const original=[Node.prototype,Element.prototype,HTMLElement.prototype,HTMLButtonElement.prototype,Element.prototype,Element.prototype];
const props=['textContent','innerHTML','hidden','disabled','ariaPressed','ariaCurrent'];
const all=()=>original.map((proto,i)=>Object.getOwnPropertyDescriptor(proto,props[i]).set)
  .concat(Element.prototype.setAttribute,Element.prototype.removeAttribute,Element.prototype.toggleAttribute);
const prior=all();
window.restored=()=>all().every((op,i)=>op===prior[i]);
document.addEventListener('click',()=>{
  const finish=beginGesture(sources);
  setTimeout(()=>{window.done={restored:restored(),list:finish()};},5);
},true);
function secretOne(){title.textContent='secret-1'}
function secretTwo(){title.textContent='secret-2'}
function shared(){
  secretOne();
  secretTwo();
}
function repeat(i){if(i>0)repeat(i-1);else secretOne()}
async function later(){await 0;secretTwo()}
async function asyncParent(){await later()}
node.onclick=()=>{
  title.textContent='secret-B';
  const text=title.firstChild;
  title.textContent='secret-B';
  window.textReplaced=text!==title.firstChild;
  const panel=document.querySelector('#inspect');
  panel.innerHTML='';
  panel.innerHTML='<b>secret-C</b>';
  const child=panel.firstChild;
  panel.innerHTML=panel.innerHTML;
  window.childReplaced=child!==panel.firstChild;
  node.setAttribute('aria-pressed',true);
  node.setAttribute('aria-pressed',true);
  window.toggled=node.toggleAttribute('hidden');
  node.hidden=false;
  node.disabled=true;
  node.setAttribute('aria-current','secret-D');
  node.removeAttribute('aria-current');
  document.querySelector('#path button:last-child').ariaPressed='true';
  node.ariaCurrent='page';
  other(node);
  document.createElement('div').textContent='detached';
  document.querySelector('textarea').textContent='secret-E';
  document.querySelector('iframe').contentDocument.body.textContent='iframe';
  try{node.setAttribute('bad name','oops')}catch(e){window.caught=e.name}
  shared();
  bridge(shared);
  eval('shared()');
  repeat(6);
  asyncParent();
};
window.limit=()=>{
  const stale=beginGesture(sources),finish=beginGesture(sources);
  for(let i=0;i<110;i++)title.textContent=String(i);
  const list=finish();
  return [stale().length,list.length,list.truncated,restored(),list===finish()];
};`;

try {
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const files={
    '/studio/gesture.js':readFileSync(new URL('../../studio/gesture.js',import.meta.url),'utf8'),
    '/studio/exercise.js':script,
    '/studio/excluded.js':"export function other(node){node.setAttribute('aria-expanded',true)};export function bridge(fn){fn()}"
  };
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:
      '<button id="secret-button">Do</button><span id="topic">secret-A</span><div id="inspect"></div>'+
      '<div id="path"><button></button><b></b><button data-step="secret-X"></button></div>'+
      '<textarea></textarea><iframe></iframe><script type="module" src="/studio/exercise.js"></script>'});
    if(Object.hasOwn(files,path))return route.fulfill({contentType:'text/javascript',body:files[path]});
    return route.abort();
  });
  await page.goto('http://127.0.0.1:43189/');
  await page.waitForFunction(()=>typeof window.limit==='function',null,{timeout:3000});
  await page.locator('#secret-button').click();
  await page.waitForFunction(()=>window.done,null,{timeout:3000});
  const data=await page.evaluate(()=>({...window.done,caught:window.caught,toggled:window.toggled,
    textReplaced:window.textReplaced,childReplaced:window.childReplaced,limit:window.limit()}));
  assert.deepEqual(errors,[]);
  assert.equal(data.restored,true);
  assert.equal(data.toggled,true);
  assert.equal(data.caught,'InvalidCharacterError');
  assert.deepEqual(data.limit,[0,48,true,true,true]);
  assert.doesNotMatch(JSON.stringify(data.list),/secret|detached|iframe|excluded/);
  // Do not assume that a browser always reuses a lone Text node. The empty
  // panel has no children to replace, but re-parsing its markup creates a new b.
  assert.equal(data.childReplaced,true);
  const replacements=data.list.filter(s=>s.values.内容变化===false);
  assert.deepEqual(replacements.map(s=>s.values.属性),data.textReplaced?['textContent','innerHTML']:['innerHTML']);
  assert(replacements.every(s=>s.values.子节点变化===true));
  const changes=data.list.filter(s=>s.values.内容变化!==false);
  const first=changes.slice(0,10);
  assert.deepEqual(first.map(s=>s.values.属性),[
    'textContent','innerHTML','aria-pressed','hidden','hidden','disabled','aria-current','aria-current',
    'aria-pressed','aria-current'
  ]);
  assert.deepEqual(first.slice(0,3).map(s=>s.values.区域),['当前问题位置','步骤详情','工作台']);
  assert.equal(first.at(-2).values.步骤序号,2);
  assert.equal(first.at(-1).values.之后,'当前页');
  for(const step of data.list){
    assert.equal(step.file,'studio/exercise.js');
    assert.equal(step.kind,'dom');
    assert.equal(step.place,'浏览器');
    const normalize=s=>s.replaceAll('-','').toLowerCase();
    assert.ok(normalize(script.split('\n')[step.line-1]).includes(normalize(step.values.属性)));
  }
  const site=code=>({file:'studio/exercise.js',line:script.split('\n').findIndex(s=>s.startsWith(code))+1});
  const callers=changes.slice(10).map(step=>step.via);
  const a=site('  secretOne();'),b=site('  secretTwo();'),common=site('  shared();');
  assert.deepEqual(callers,[
    [a,common],[b,common], // distinct helpers reached through the same call
    [a],[b],              // unlisted bridge
    [a],[b],              // anonymous eval
    Array(5).fill(site('function repeat(')),
    [site('async function later(')] // resume has no synchronous link to asyncParent
  ]);
  console.log('PASS gesture: live writes, synchronous callers, privacy, restoration and bounds');
}finally{await browser.close()}
