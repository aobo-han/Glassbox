import {randomUUID} from 'node:crypto';
import {mergeReceipt} from './sample.mjs';
import {explore,observedRef} from './agent.mjs';
import {contrast,prepare} from './experiments.mjs';

const traces=new Map(),runs=new Map();
const validId=id=>typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id);
let asking=false,experimentCount=0;
function put(map,key,val,max=24){
 map.set(key,val);
 while(map.size>max)map.delete(map.keys().next().value);
}
export function receipt(id,events){
 if(validId(id))put(traces,id,events)
}
export function archive(id){
 const rec=runs.get(id);
 if(!rec)return null;
 return {original:rec.run,explorations:[...rec.plans.values()]};
}
async function read(req){
 let s='';req.setEncoding('utf8');
 for await(const chunk of req){s+=chunk;if(s.length>12000)throw Error('输入过长。')}
 try{return JSON.parse(s)}catch{throw Error('请求格式不正确。')}
}
export async function handle(req,res,send){
 const b=await read(req);
 if(req.url==='/api/record'){
   if(!validId(b.operation)||runs.has(b.operation))return send(400,{error:'操作标识无效'});
   const run=mergeReceipt(b.operation,b.points,traces.get(b.operation));
   traces.delete(b.operation);
   put(runs,run.runId,{run,plans:new Map()},16);
   return send(200,{runId:run.runId});
 }
 const container=runs.get(b.runId);
 if(!container)return send(404,{error:'这次记录已过期，请重新使用演示表单。'});
 const {run,plans}=container;
 if(req.url==='/api/experiment'){
   const entry=plans.get(b.planId);
   if(!entry?.plan)return send(409,{error:'请先选择一个预测。'});
   if(experimentCount>=2)return send(429,{error:'另一个实验还没结束，请稍后重试。'});
   experimentCount++;
   try{
     const result=await contrast(run,entry.plan);
     entry.result={...result,time:Date.now()};
     const {evidence,...brief}=result;
     return send(200,brief);
   }finally{experimentCount--}
 }
 let response;
 if(req.url==='/api/manual'){
   const plan=prepare(run,b);
   response={plan,answer:'手动预测 · 两组都使用独立的演示数据，只有所选条件不同。',tools:[],
     refs:[observedRef(run.events[0]),observedRef(run.events.at(-1))]};
 }else{
   if(typeof b.question!=='string'||!b.question.trim()||b.question.length>500||!Number.isInteger(b.step)||!run.events[b.step-1])return send(400,{error:'请选择步骤并填写 1–500 字的问题。'});
   if(asking)return send(409,{error:'另一条提问还在调查，请稍候。'});
   const close=new AbortController();
   res.once('close',()=>close.abort());
   const signal=AbortSignal.any([close.signal,AbortSignal.timeout(180000)]);
   asking=true;
   try{
     const question=b.question.replace(/sail2026|not-right|manyu_research=[^ ;]+/gi,'[已隐藏]');
     response=await explore({run,step:b.step,question,prior:plans.get(b.previous),signal});
     response.question=question;response.focus=b.step;
   }finally{asking=false}
 }
 const planId=randomUUID();
 response={...response,planId,preparedAt:Date.now()};
 put(plans,planId,response,10);
 send(200,response)
}
