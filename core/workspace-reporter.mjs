// Loaded only by the Node test process. Its reporter stream is separate from
// test stdout/stderr. Never copy arbitrary console output into the browser.
import {createHook} from 'node:async_hooks';
import {relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {getCallSites,stripVTControlCharacters} from 'node:util';

const epoch=()=>performance.timeOrigin+performance.now();
const local=file=>relative(process.cwd(),file.startsWith('file:')?fileURLToPath(file):file).replaceAll('\\','/');
const text=(value,limit)=>stripVTControlCharacters(String(value)).split(/[\r\n]/,1)[0]
  .replaceAll(process.cwd()+'\\','').replaceAll(process.cwd().replaceAll('\\','/')+'/','').slice(0,limit);
const started=epoch(),workers=[],sites=new Map();
let truncated=false;

// The 'worker' event fires on a later tick. Capture the constructor's source
// here and join on threadId once Node has initialized the resource. The event
// and exit timestamps measure lifetime, not CPU use or time spent runnable.
const hook=createHook({init(id,type,trigger,resource){
  if(type!=='WORKER'||sites.size>=512)return;
  try{
    const caller=getCallSites().find(c=>c.scriptName&&c.scriptName!==import.meta.url&&!c.scriptName.startsWith('node:'));
    if(caller)sites.set(resource,{file:local(caller.scriptName),line:caller.lineNumber});
  }catch{} // Native or evaluated code may have no file location.
}}).enable();
function observe(worker){
  if(workers.length>=512){truncated=true;return}
  const lane={threadId:worker.threadId,start:epoch()};
  for(const [resource,site] of sites){
    if(resource.threadId!==lane.threadId)continue;
    lane.site=site;sites.delete(resource);break;
  }
  workers.push(lane);
  worker.once('exit',()=>{lane.end=epoch()});
}
process.on('worker',observe);

// In the Node 24 test stream, t.diagnostic follows the corresponding result
// and repeats the test declaration's location. Do not infer ownership from
// completion time (concurrent tests), test names, or arbitrary console text.
function observation(message){
  const prefix='glassbox: ';
  if(typeof message!=='string'||message.length>1800||!message.startsWith(prefix))return;
  let raw;
  try{raw=JSON.parse(message.slice(prefix.length))}
  catch{return}
  const {file,line,label}=raw||{};
  if(typeof file!=='string'||!file||file.length>512||typeof label!=='string'||
    !label.trim()||label.length>180||!Number.isSafeInteger(line)||line<1||
    /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(file+label))return;
  return {file,line,label:text(label.trim(),180)};
}

export default async function* reporter(source){
  const cases=[];
  let count,owner,remaining=128;
  for await(const {type,data} of source){
    if(type==='test:summary')count=data.counts.tests;
    if(type==='test:diagnostic'){
      if(!owner||!remaining||data.file!==owner.file||data.line!==owner.line||
        data.column!==owner.column||data.nesting!==owner.nesting)continue;
      const entry=cases.at(-1);
      if(entry.observations?.length>=12)continue;
      const site=observation(data.message);
      if(!site||entry.observations?.some(o=>o.file===site.file&&o.line===site.line&&o.label===site.label))continue;
      (entry.observations??=[]).push(site);
      remaining--;
      continue;
    }
    owner=undefined;
    if(!['test:pass','test:fail'].includes(type)||data.details.type==='suite')continue;
    if(cases.length>=2000){truncated=true;continue}
    const status=data.skip||data.todo?'skip':type==='test:pass'?'pass':'fail';
    const entry={file:data.file?local(data.file):'',line:data.line,label:text(data.name,180),
      status,ok:status==='pass',duration:data.details.duration_ms};
    if(status==='fail'){
      const error=data.details.error;
      const message=text(error?.cause?.message||error?.message||'测试未通过',300);
      entry.error=error?.failureType==='testTimeoutFailure'?'单项测试超时：'+message:
        entry.line===1&&entry.file===entry.label.replaceAll('\\','/')?'初始化失败：'+message:message;
    }
    cases.push(entry);
    if(entry.ok&&data.file&&data.line)owner=data;
  }
  process.off('worker',observe);
  hook.disable();
  yield JSON.stringify({started,ended:epoch(),workers,cases,count,truncated});
}
