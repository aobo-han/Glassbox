import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {digest} from '../studio/importer/project.js';
import {launch} from './self-browser.mjs';

const read=url=>readFileSync(url,'utf8').replace(/\r\n?/g,'\n');
const poolFile=new URL('../checks/learning/shared-pool.py',import.meta.url);
export function poolProject(){
  const sources={'shared-pool.py':read(poolFile)};
  return {id:'pool',name:'线程池实验',version:digest(sources),sources};
}

const combinations=[
  [1,false,false,'单独搜索'],
  [1,true,false,'1 个线程'],
  [2,true,false,'2 个线程'],
  [2,true,true,'2 个线程＋锁'],
  [3,true,true,'3 个线程＋锁']
];

async function testPool(signal){
  const {version}=poolProject();
  let output;
  try{
    const result=await promisify(execFile)('python',['-I','-B',fileURLToPath(poolFile)],{
      signal,windowsHide:true,maxBuffer:8192,timeout:15000
    });
    output=result.stdout;
  }catch(error){
    if(error.code==='ENOENT')throw Error('找不到 Python 3，请先将 python 加入 PATH。');
    throw Error('线程池实验没有完成，请检查 Python 3 和本机回环连接。');
  }
  if(poolProject().version!==version)throw Error('实验期间源码已变化，请重新打开项目。');
  const lines=output.trim().split(/\r?\n/).slice(1);
  if(lines.length!==combinations.length)throw Error('线程池实测不完整，未生成对照。');
  const cases=combinations.map(([workers,overlap,locked,label],i)=>{
    const [n,both,lock,enqueue,acquire,...events]=lines[i].trim().split(/\s+/);
    const order=events.join(' ').split(' -> ');
    const queue=Number(enqueue),inside=Number(acquire);
    const expected=overlap?['submit','start','access','release']:['submit','start','access'];
    if(Number(n)!==workers||both!==(overlap?'True':'False')||lock!==(locked?'True':'False')||
       ![queue,inside].every(v=>Number.isFinite(v)&&v>=0)||
       order.length!==expected.length||!expected.every(name=>order.includes(name))){
      throw Error('无法核对线程池配置或采样值。');
    }
    // Compare event order, not a fixed time threshold that depends on the host.
    const ok=order[0]==='submit'&&order.indexOf('start')<order.indexOf('access')
      &&(!overlap||workers>1||order.indexOf('release')<order.indexOf('start'))
      &&(!locked||order.indexOf('release')<order.indexOf('access'));
    return {workers,overlap,locked,label,queue,inside,order,ok};
  });
  return {project:'pool',version,cases};
}

// Match studio/reading.js ordering and the server's normalized JSON response.
export function readingSources(){
  const files=['index.html','page.css','main.js','lib/books.js','lib/storage.js','data/books.json'];
  const sources={};
  for(const file of files){
    const text=read(new URL('../studio/reading/'+file,import.meta.url));
    sources[file]=file.endsWith('.json')?JSON.stringify(JSON.parse(text)):text;
  }
  return sources;
}

// Run unchanged application code. Reading a snapshot bypasses both probes.
function observeStorage(){
  const {getItem,setItem}=Storage.prototype;
  const reads=[],writes=[];
  let before={...localStorage};
  Storage.prototype.getItem=function(key){
    const value=getItem.apply(this,arguments);
    if(this===localStorage)reads.push({key,value});
    return value;
  };
  Storage.prototype.setItem=function(key,value){
    const result=setItem.apply(this,arguments);
    if(this===localStorage)writes.push({key,value:String(value)});
    return result;
  };
  window.readingSample=()=>{
    const bookId=document.querySelector('#book').value;
    const data={
      bookId,before:before[bookId]??null,stored:getItem.call(localStorage,bookId),
      reads:reads.splice(0),writes:writes.splice(0),
      text:document.querySelector('output').textContent,
      percent:document.querySelector('progress').value
    };
    before={...localStorage};
    return data;
  };
}

function readingCase(sample,action,label,expectedBefore,increment,expectedTotal,bookId='tide'){
  const featureId='reading:'+action;
  const expectedMax=bookId==='letter'?160:192;
  const finish=expectedTotal===expectedMax?'已读完':'还剩 '+(expectedMax-expectedTotal)+' 页';
  const {text,stored,percent}=sample;
  const displayed=/^(\d+) \/ (\d+) 页/.exec(text);
  const total=displayed?Number(displayed[1]):null,max=displayed?Number(displayed[2]):null;
  const before=sample.before===null?null:Number(sample.before);
  const reads=sample.reads.length,writes=sample.writes.length;
  const readValues=sample.reads.map(op=>op.value),writeValues=sample.writes.map(op=>op.value);
  const previous=expectedBefore===null?null:String(expectedBefore);
  const expectedWrite=action==='submit';
  const ok=sample.bookId===bookId&&sample.before===previous
    &&text===expectedTotal+' / '+expectedMax+' 页 · '+finish
    &&percent===Math.round(100*expectedTotal/expectedMax)
    &&reads===1&&readValues[0]===previous
    &&[...sample.reads,...sample.writes].every(op=>op.key===bookId)
    &&writes===Number(expectedWrite)&&(!expectedWrite||writeValues[0]===String(expectedTotal))
    &&stored===(expectedWrite?String(expectedTotal):previous);
  return {featureId,label,bookId:sample.bookId,before,increment,total,max,percent,text,reads,writes,
    readValues,writeValues,stored,ok};
}

async function testReading(signal){
  const sources=readingSources(),version=digest(sources);
  const origin='http://127.0.0.1:43190';
  const types={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json'};
  const browser=await launch();
  const close=()=>browser.close().catch(()=>{});
  signal.addEventListener('abort',close,{once:true});
  try{
    signal.throwIfAborted();
    const context=await browser.newContext({serviceWorkers:'block',offline:true});
    context.setDefaultTimeout(5000);
    await context.addInitScript(observeStorage);
    await context.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url()),file=url.pathname.slice(1);
      if(request.method()!=='GET'||url.origin!==origin||url.search||!Object.hasOwn(sources,file))return route.abort();
      return route.fulfill({contentType:types[file.split('.').at(-1)],body:sources[file]});
    });
    let page=await context.newPage();
    const cases=[];
    const sample=async(...args)=>{
      await page.waitForFunction(()=>document.querySelector('output')?.textContent&&!document.querySelector('button').disabled);
      const result=await page.evaluate(()=>window.readingSample());
      if(args.length)cases.push(readingCase(result,...args));
    };
    const submit=async(label,before,increment,total)=>{
      await page.locator('#pages').fill(String(increment));
      await page.locator('button').click();
      await sample('submit',label,before,increment,total);
    };
    await page.goto(origin+'/index.html');
    await sample('load','首次打开',null,0,0);
    await submit('初次记录',null,24,24);
    await page.reload();
    await sample('load','刷新页面',24,0,24);
    await page.locator('#book').selectOption('letter');
    await sample('change','换到新书',null,0,0,'letter');
    await page.locator('#book').selectOption('tide');
    await sample('change','切回原书',24,0,24);
    await submit('超过总页数',24,180,192);
    await submit('已读完再记',192,1,192);
    await page.locator('#book').selectOption('letter');
    await sample(); // Discard this setup action before measuring the switch back.
    await page.locator('#book').selectOption('tide');
    await sample('change','切回已读完',192,0,192);
    await page.close();
    page=await context.newPage();
    await page.goto(origin+'/index.html');
    await sample('load','重开已读完',192,0,192);
    return {project:'reading',version,cases};
  }finally{
    signal.removeEventListener('abort',close);
    await close();
  }
}

const running=new Set();
export async function featureTests(req,res,send){
  let raw='';
  req.setEncoding('utf8');
  for await(const part of req){
    raw+=part;
    if(raw.length>128)return send(413,{error:'测试请求过长。'});
  }
  let input;
  try{input=JSON.parse(raw)}catch{return send(400,{error:'测试请求格式不正确。'})}
  const project=input?.project;
  if(!['reading','pool'].includes(project)||Object.keys(input).length!==1)
    return send(400,{error:'只能运行内置的拾页或线程池测试。'});
  if(running.has(project))return send(429,{error:'此项目正在测试，请稍候。'});
  if(res.destroyed)return;
  const stop=new AbortController();
  const abort=()=>stop.abort();
  res.once('close',abort);
  const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(30000)]);
  running.add(project);
  try{
    const result=await (project==='pool'?testPool(signal):testReading(signal));
    if(!res.destroyed)send(200,result);
  }catch(e){
    const error=signal.aborted?'测试已停止或超时，请重试。':
      /^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,140):'未能完成测试，请检查本地运行环境。';
    if(!res.destroyed)send(503,{error});
  }finally{
    running.delete(project);
    res.off('close',abort);
  }
}
