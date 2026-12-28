import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {files,version,measures,variantLabels,metricNames,fixture,describeRun} from './sample.mjs';
import {simulate} from './isolate.mjs';
import {prepare,contrast} from './experiments.mjs';
import {archive} from './routes.mjs';
import {localJob,occupied} from './local-jobs.mjs';

const sample=JSON.parse(readFileSync(new URL('./fixtures/login.json',import.meta.url),'utf8'));
// One local CLI process at a time. A second tab can wait visibly, and closing
// or cancelling that tab removes its request before any model call starts.
let busy=false;
const waiting=new Set();
async function acquire(signal){
  if(signal.aborted)return false;
  if(!busy){busy=true;return true}
  return new Promise(resolve=>{
    const start=()=>{signal.removeEventListener('abort',drop);waiting.delete(start);resolve(true)};
    const drop=()=>{waiting.delete(start);resolve(false)};
    waiting.add(start);
    signal.addEventListener('abort',drop,{once:true});
  });
}
function release(){
  const next=waiting.values().next().value;
  if(next)next();else busy=false;
}
const lookup=id=>id===sample.runId?sample:archive(id)?.original;

function view(run){
  if(!run||run.version!==version)return null;
  const options=[];
  const metrics=measures(run);
  for(const [variable,labels] of Object.entries(variantLabels)){
    for(const [to,name] of Object.entries(labels)){
      for(const metric of ['opened','sent','session','lookup','found','checked']){
        if(metrics[metric]==null)continue;
        try{
          prepare(run,{variable,to,metric,expected:true});
          options.push({id:[variable,to,metric].join('/'),label:'改为'+name,
            metric:metricNames[metric],before:metrics[metric]?'是':'否'});
        }catch{ /* Cannot hold the other input fixed. */ }
      }
    }
  }
  const base=fixture(run);
  const first=base?.passcode==='empty'?'passcode/different/sent':
    metrics.opened?'passcode/different/opened':metrics.found?'passcode/matching/opened':null;
  const at=options.findIndex(o=>o.id===first);
  if(at>0)options.unshift(...options.splice(at,1));
  return {id:run.runId,version,events:run.events,options};
}
export function loginInfo(){
  return {id:'manyu',name:'漫屿 · 旅行手记',version,sources:files,sample:view(sample)};
}
export function loginRun(id){return view(lookup(id))}

// A saved trace can reproduce a fixture, never authenticate an observation.
// No client-supplied source, request body, account or cookie is executed.
async function recover(id,saved,resident){
  if(!saved)return resident;
  const {events}=saved;
  if(saved.id!==id||saved.projectId!=='manyu'||saved.version!==version||
    !Array.isArray(events)||![3,9,10].includes(events.length)||
    events.some(e=>!e||!e.value||typeof e.kind!=='string'))return null;
  let run=resident;
  if(!run){
    const params=fixture({events,coverage:{partial:false}});
    if(!params||!['known','other','empty'].includes(params.account))return null;
    const points=await simulate(params);
    run=describeRun(points,{origin:'supplement',parentRun:id});
  }
  const canonical=run.events.map(({kind,file,line,value})=>({kind,file,line,value}));
  return isDeepStrictEqual(canonical,events)?run:null;
}

let trials=0;
export async function studio(req,res,send){
  const ask=req.url==='/api/studio/inquire';
  let raw='';
  req.setEncoding('utf8');
  for await(const s of req){
    raw+=s;
    if(raw.length>(ask?2100000:8192))return send(413,{error:'超出本次分析的记录范围。'});
  }
  const input=JSON.parse(raw);
  if(ask){
    const stream=req.headers?.accept==='application/x-ndjson';
    if(busy&&(!stream||waiting.size>=2))return send(429,{error:'其他问题仍在分析，队列已满。请稍后重试。'});
    const stop=new AbortController();
    res.once('close',()=>stop.abort());
    if(res.destroyed)return;
    const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(150000)]);
    const emit=(type,data)=>{if(!res.destroyed)res.write(JSON.stringify({type,data})+'\n')};
    if(stream){
      res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});
      if(busy||occupied())emit('waiting',null);
    }
    if(!await acquire(signal)){
      emit('error','排队超时，尚未开始分析。请稍后重试。');
      return res.end();
    }
    try{
      const {inquire}=await import('./studio-inquiry.mjs');
      if(!stream)return send(200,await localJob(()=>inquire(input,signal)));
      try{
        const result=await localJob(()=>{
          signal.throwIfAborted();
          emit('start',null);
          return inquire(input,signal,undefined,entry=>emit('progress',entry));
        });
        emit('result',result);
      }catch(e){
        emit('error',signal.aborted?'调查已停止或超时。':/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,160):'调查中断，原记录仍可核对。');
      }finally{res.end()}
      return;
    }finally{release()}
  }
  if(trials>=2)return send(429,{error:'正在运行实验，请稍候。'});
  if(typeof input?.id!=='string'||!/^[a-f0-9-]{36}$/i.test(input.id)||
    !['same','change'].includes(input.expected)||typeof input.optionId!=='string')
    return send(400,{error:'请选择一条记录、一个改动和一个预测。'});
  trials++;
  try{
    const resident=lookup(input.id);
    const run=await recover(input.id,input.saved,resident);
    if(!run||run.version!==version)return send(409,{error:'无法按当前版本复核保存的操作，请重新登录后再实验。历史结果仍可查看。'});
    const option=view(run).options.find(o=>o.id===input.optionId);
    if(!option)return send(400,{error:'这个条件无法单独改变。'});
    const [variable,to,metric]=option.id.split('/');
    const plan=prepare(run,{variable,to,metric,expected:input.expected==='change'?option.before==='否':option.before==='是'});
    const {evidence,rows}=await contrast(run,plan);
    const show=v=>v==null?null:v?'是':'否';
    return send(200,{before:show(rows[0].before),after:show(rows[0].after),faithful:evidence.faithful,
      rows:rows.map(r=>({name:r.name,before:show(r.before),after:show(r.after)})),
      detail:(resident?'':'已用同版副本逐步核对保存的记录，未重新提交登录。')+
        '两次都在独立副本中运行，分别经过 '+evidence.before.events.length+' 步和 '+evidence.after.events.length+' 步。实际登录状态未改变。',
      events:evidence.after.events});
  }finally{trials--}
}
