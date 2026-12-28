import {parentPort,workerData} from 'node:worker_threads';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {observeSource} from './observe-source.mjs';

// The observer is installed before importing the workbench, only inside this
// disposable worker. Each projection explicitly picks safe values for the UI.
const {action,optionId,source}=workerData;
const inquiry=action==='inquiry';
const say=x=>x==null?'未知':x?'是':'否';
const fields={matching:'匹配',different:'不匹配',empty:'留空',known:'示例账号',other:'其他账号'};
const marks=inquiry?{
  'studio/investigation.js':{
    'requestContext:return':v=>['整理提问材料','整理选中位置、操作记录和源码。这里只在本地构建材料，不向模型发送。',
      {选中步骤:v.focus+1,步骤数:v.run.steps.length,源文件数:Object.keys(v.project.sources).length}]
  },
  'core/investigation.mjs':{
    'investigation:catalog':v=>['建立步骤目录','每一步先有一个编号。可以从目录点名要看的步骤，再取出它的值。',
      {可选步骤:v.map(e=>e.id).join('、')}],
    'trace:event':v=>['调取实测值','这条记录来自那次操作。它能说明当时发生了什么。',{编号:v.id,步骤:v.title,...v.values}],
    'source:item':v=>['取出源码','这条材料说明程序是怎么写的。仅仅读到它，不能据此断言它运行过。',
      {编号:v.id,位置:v.file+':'+v.line}],
    'execute:row.observedSteps':v=>['按位置核对','用文件名和行号匹配本次取出的步骤。没有匹配，不代表代码没有运行。',
      {关联数量:v.length,命中:v.join('、')||'未取到对应步骤'}]
  }
}:{
  'studio/login.js':{
    'loginEvidence:return':v=>['提取原记录','从这次登录记录提取步骤，保留条件类别和结果，不需要重新输入账号。',
      {步骤数:v.events.length,最后一步:run.steps.at(-1).title}]
  },
  'core/studio.mjs':{
    'studio:run':v=>['核对记录','服务端把提交的记录和同版本样本核对。不能复核的记录不能充当基准。',
      {核对通过:!!v,核对步骤数:v?.events.length??0}],
    'studio:plan':v=>['写下预测','先确定要改变什么、观察什么。预测留到实测后再核对。',
      {改动:fields[v.to],观察项:v.metric,预测结果:say(v.expected)}]
  },
  'core/experiments.mjs':{
    'contrast:test':v=>['准备改动条件','复制原条件，替换这次选中的一项。两个副本使用各自的输入。',
      {账号类别:fields[v.account],口令条件:fields[v.passcode]}],
    'contrast:faithful':v=>['基准能否重现','逐步比较原记录和基准副本的事件类型、数值。对不上就不能拿它验证预测。',{逐步一致:v}],
    'contrast:rows':v=>['并排整理结果','把选定的观察项放在第一行，其他指标仍然保留。',
      {观察项:v[0].name,之前:say(v[0].before),之后:say(v[0].after),共计:v.length}]
  },
  'core/isolate.mjs':{
    'simulate:worker':(v,n)=>[steps.some(s=>s.kind==='studio.plan')?'启动独立副本 '+n:'重建操作以复核',
      '每一份都交给单独的执行线程，用临时数据重放，不操作正在使用的页面。',
      {已启动线程:v.threadId>0,本轮第几个:n}]
  },
  'core/evidence.mjs':{
    'judge:return':v=>['核对实验预测',v.reason,{服务端判定:v.verdict}]
  },
  'studio/records.js':{
    'decide:return':v=>['计算显示结果','工作台的判定函数根据基准、前后值和预测，决定该显示什么。这里在本地调用同一函数。',
      {工作台判定:v}]
  }
};

let steps;
globalThis.__glassboxTap=({file,line,key},value)=>{
  const kind=key.replace(':','.');
  const n=steps.filter(s=>s.kind===kind).length+1;
  const [title,detail,values]=marks[file][key](value,n);
  steps.push({file,line,kind,title,detail,values,place:file.startsWith('core/')?'服务器':undefined});
  return value;
};
const urls=new Map(Object.keys(marks).map(file=>[new URL('../'+file,import.meta.url).href,file]));
registerHooks({load(url,context,next){
  const file=urls.get(url);
  if(!file)return next(url,context);
  const raw=readFileSync(new URL(url),'utf8').replaceAll('\r\n','\n');
  const source=observeSource(file,raw,new Set(Object.keys(marks[file])));
  return {format:'module',source,shortCircuit:true};
}});

const {loginInfo,studio}=await import('./studio.mjs');
const {convert,loginEvidence}=await import('../studio/login.js');
const {decide}=await import('../studio/records.js');
const {requestContext}=await import('../studio/investigation.js');
const {investigation}=await import('./investigation.mjs');
const project=loginInfo();
const run={...convert(source?.original??project.sample,!source),projectId:project.id,chat:[]};

async function experiment(option){
  const initial=source?.expected??'change';
  const expected=option?.startsWith('reverse')?(initial==='change'?'same':'change'):initial;
  const id=source?.optionId??('passcode/'+(option==='empty'?'empty':'matching')+'/opened');
  const choice=run.options.find(o=>o.id===id);
  if(!choice)throw Error('当前历史样本无法验证该项改动。');
  const input={id:run.id,optionId:id,expected,saved:loginEvidence(run)};
  // The actual route handler with an in-process transport, not a browser login.
  const req=Object.assign(Readable.from([JSON.stringify(input)]),{url:'/api/studio/contrast'});
  const {status,result}=await studio(req,{},(status,result)=>({status,result}));
  if(status!==200)throw Error(result.error);
  const verdict=decide(choice,expected,result);
  const metric=choice.metric;
  const metrics={'原实验的判定':verdict,'基准副本的实测结果':result.before,
    [action==='contrast'?'改动副本能否打开手记':'改动副本的实测结果']:result.after};
  const prediction=expected==='same'?'保持不变':'会改变';
  const focus=action==='prediction'?steps.findIndex(s=>s.kind==='judge.return'):0;
  const replay={before:result.before,after:result.after,verdict,faithful:result.faithful};
  return {steps,metrics,metric,focus,replay,faithful:result.faithful,summary:'「'+metric+'」：基准为“'+result.before+'”，改动后为“'+result.after+
    '”。原实验预测“'+prediction+'”，工作台判定为“'+verdict+'”。'};
}

function gather(option){
  const i=run.focus,step=run.steps[i];
  const ctx=investigation(requestContext(project,run,i,'这一步发生了什么？',null,[run]));
  const calls=[{tool:'lines',arg:step.file+':'+step.line}];
  if(option!=='code-only')calls.unshift({tool:'steps',arg:'E'+(i+1)});
  ctx.execute(calls,2);
  const row=ctx.packet.code[0];
  if(!row||ctx.log.some(c=>c.status!=='ok'))throw Error('未取到指定证据。');
  const count=row.observedSteps.length;
  return {steps,faithful:row.file===step.file&&row.line===step.line,
    metrics:{'这行源码关联的实测步骤数':count,'取回源码行数':ctx.packet.code.length},
    summary:'本地查证取出「'+step.title+'」对应的源码 '+row.file+':'+row.line+'，关联到 '+count+' 条实测步骤。'+
      (count?'位置相同的代码和步骤可以一起核对。':'只查源码，不能据此判断这次有没有执行。')};
}

async function inspect(option){
  steps=[];
  return inquiry?gather(option):experiment(option);
}
const base=await inspect();
const variant=optionId?await inspect(optionId):null;
parentPort.postMessage({base,variant});
