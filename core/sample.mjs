import {readFileSync} from 'node:fs';
import {names,instrument} from '../glassbox/instrument.js';
import {record,revision} from './evidence.mjs';

export const locations=new Map();
export const files=Object.fromEntries([...names,'server/sessions.js'].map(file=>[file,readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n')]));
export const lines=Object.fromEntries(Object.entries(files).map(([f,s])=>[f,s.split('\n')]));
export const version=revision(files);
export const modules=new Map(names.map(f=>[new URL('../'+f,import.meta.url).href,instrument(f,files[f],locations)]));
export const labels={read:'读取字段',check:'检查完整性',empty:'提示补填',send:'发出请求',accept:'接收请求',lookup:'查询账号',verify:'核对结果',session:'生成临时会话',reject:'返回拒绝',respond:'返回成功',receive:'读取响应',home:'打开手记',denied:'提示错误'};
export const metricNames={sent:'发送登录请求',opened:'打开手记',lookup:'执行账号查询',session:'创建新会话',checked:'执行口令核对',found:'查到账号',ok:'返回成功',blocked:'提示补填'};
export const variantLabels={account:{known:'演示账号',other:'不存在的示例账号',empty:'空账号'},passcode:{matching:'与示例匹配的口令',different:'不匹配的口令',empty:'空口令'}};
const accountType=a=>a==='linxia'?'known':a?'other':'empty';
const metricsAt={sent:'send',opened:'home',lookup:'lookup',session:'session',checked:'verify',found:'lookup',ok:'receive',blocked:'empty'};

// Never trust the client with reporting a backend event or retaining arbitrary values.
function values(id,v={}){
  switch(id){
    case 'read':case 'send':case 'accept':return {account:accountType(v.account),hasPasscode:!!v.passcode};
    case 'check':return {complete:v.complete===true};
    case 'lookup':return {found:!!v.row};
    case 'verify':return {found:v.found===true,matchCalls:v.matchCalls,matched:v.matchCalls>0?v.correct===true:null};
    case 'session':return {created:true};
    case 'receive':case 'reject':case 'respond':return {status:[200,401].includes(v.status)?v.status:null,ok:v.body?.ok===true};
    default:return {};
  }
}
export function describeRun(raw,{operationId,origin='original',parentRun=null,partial=false}={}){
 const points=raw.map(({id,time,value},i)=>{
   const at=locations.get(id);
   if(!at)throw Error('未知步骤');
   const web=at.file.startsWith('web/');
   return {line:at.line,file:at.file,kind:id,step:i+1,time,component:web?'browser':id==='lookup'?'server→sqlite':'server',
     source:origin==='original'?web?'browser-marker':'server-marker':'isolated-worker',value:values(id,value)};
 });
 const run=record({project:'manyu',version,operationId,origin,parentRun,action:'登录',points,sources:lines,
   coverage:{scope:'selected-statements',partial,dbWrites:false,serverObserved:raw.some(p=>p.id==='accept')}});
 return run;
}
export function mergeReceipt(operationId,web,server){
 if(!Array.isArray(web)||![3,5].includes(web.length)||web.some(e=>!Number.isSafeInteger(e.time)||!locations.get(e.id)?.file.startsWith('web/')))throw Error('前端步骤不完整');
 const path=web.map(e=>e.id).join(',');
 if(!['read,check,empty','read,check,send,receive,home','read,check,send,receive,denied'].includes(path))throw Error('未覆盖的前端路径');
 if(web[1].value.complete!==(web.length===5)||Boolean(server)!==(web.length===5))throw Error('请求记录没有配对');
 if(!server)return describeRun(web,{operationId});
 const res=server.at(-1).value;
 if(res.status!==web[3].value.status||res.body.ok!==web[3].value.body.ok||res.body.ok!==(web.at(-1).id==='home'))throw Error('响应未配对');
 return describeRun([...web.slice(0,3),...server,...web.slice(3)],{operationId});
}

export function measures(run){
 const e=k=>run.events.find(s=>s.kind===k),remote=!!e('accept');
 const closed=!run.coverage.partial&&!!(e('home')||e('denied')||e('empty'));
 const r={};
 for(const [m,event] of Object.entries(metricsAt)){
   const present=e(event);
   if(m==='found')r[m]=present?.value.found??null;
   else if(m==='checked')r[m]=present?present.value.matchCalls>0:null;
   else if(m==='ok')r[m]=present?.value.ok??null;
   else if(present)r[m]=true;
   else if(!closed||(['lookup','session'].includes(m)&&!remote&&!e('empty')))r[m]=null;
   else r[m]=false;
 }
 return r
}
export function fixture(run){
 const e=k=>run.events.find(s=>s.kind===k);
 const read=e('read')?.value,verify=e('verify')?.value;
 if(!read||run.coverage.partial)return null;
 if(read.hasPasscode&&read.account==='known'&&!verify?.matchCalls)return null;
 return {account:read.account,passcode:!read.hasPasscode?'empty':verify?.matched?'matching':'different'}
}
