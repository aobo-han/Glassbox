import {randomUUID} from 'node:crypto';
import {fork} from 'node:child_process';
import {digest} from '../../studio/digest.js';
import {verificationPlan,verifyProject} from '../explore-actions.mjs';
import {isTest,nodeExecutable,terminate} from '../workspace-tests.mjs';
import {readWorkspace} from '../workspace.mjs';
import {overlappingHunks} from './workspace-state.mjs';
import {object,V2Error} from './errors.mjs';

const plans=new WeakMap();
function planFor(state,id){
  const f=state.features.get(id);
  if(!f)return;
  if(!plans.has(f))plans.set(f,verificationPlan(state.explorer,f.id));
  return plans.get(f);
}

// Only offer interventions identified in this version. In particular, a
// browser request never supplies a storage key, path, executable or mock URL.
export function experimentOptions(state,featureId,node){
  const plan=planFor(state,featureId);
  if(!plan)return [];
  const {project,features}=state,f=features.get(featureId);
  const options=[];
  for(const item of plan.experiments||[]){
    const storage=item.kind==='reload';
    if(storage?!['storage','trigger'].includes(node.kind):!['handler','trigger'].includes(node.kind))continue;
    options.push({id:item.id,label:item.label,kind:storage?'storage':'input-boundary',
      description:item.description,metric:storage?'刷新后的页面':'标准输出、错误输出和退出码',
      location:{file:item.file,line:item.line}});
  }
  const location=node.location;
  const key=kind=>kind+':'+digest([project.version,featureId,node.id]);
  if(f.action&&node.kind==='network'){
    options.push({id:key('network-mock'),kind:'network-mock',label:'模拟接口返回 422',location,
      description:'在离线页面点击后，仅将第一条 fetch / XHR 的模拟状态码从 200 改为 422。',metric:'页面显示与控件状态'});
  }
  if(plan.kind==='node'&&location&&['trigger','handler'].includes(node.kind)){
    const hunk=changeAt(state,location);
    const description=hunk?'在临时副本中仅还原 '+location.file+' 第 '+hunk.start+' 行的这处改动，与当前源码比较。':
      '在两个临时源码副本中运行同一组测试，只把进程时区从 UTC 改为 Asia/Shanghai。';
    options.push({id:key('node-test')+':'+digest(hunk??'TZ'),kind:'node-test',location,
      label:hunk?'还原一处改动并对比测试':'对比不同时区的测试结果',description,metric:'各用例通过、失败与跳过状态'});
  }
  return options;
}

function changeAt(state,location){
  const {file}=location;
  if(state.addedFiles.has(file)||isTest(file,state.project.sources[file]))return;
  return overlappingHunks(state.hunks,location).find(h=>h.added.length);
}

export async function runExperiment(state,builder,body,signal){
  if(body?.confirmed!==true)throw new V2Error(403,'CONFIRMATION_REQUIRED','请先明确确认运行对照实验。');
  const {featureId,nodeId,optionId,prediction,params={}}=body;
  if(![featureId,nodeId,optionId,prediction].every(v=>typeof v==='string'&&v.trim()&&v.length<=600)||!object(params))
    throw new V2Error(400,'INVALID_EXPERIMENT','请提供功能、节点、实验选项及预测。');
  const node=builder.graph(featureId).nodes.find(n=>n.id===nodeId);
  const option=node&&experimentOptions(state,featureId,node).find(item=>item.id===optionId);
  if(!option)throw new V2Error(409,'STALE_EXPERIMENT','选项与当前功能、节点或版本不匹配，请重新选择。');
  const {version}=state.project;
  const current=()=>{
    signal?.throwIfAborted();
    if(readWorkspace(state.root).version!==version)throw new V2Error(409,'STALE_EXPERIMENT','源码已变化，请重新选择实验。');
  };
  current();
  const {rows,summary,different,lanes}=await execute(state,featureId,option,prediction,signal);
  current();
  const verdict=different==null||!['change','same'].includes(prediction)?'inconclusive':
    different===(prediction==='change')?'supported':'conflict';
  return {result:{id:randomUUID(),optionId,prediction,verdict,summary,rows,tier:'experiment',version},lanes};
}

function row(name,baseline,variant){
  return {name,baseline,variant,changed:baseline!==variant};
}

async function execute(state,id,option,prediction,signal){
  const {root,explorer,project,features}=state,f=features.get(id);
  const plan=planFor(state,id);
  try{
    if(option.kind==='node-test'){
      const {nodeTrial}=await import('./node-trial.mjs');
      return await nodeTrial(state,plan,changeAt(state,option.location),option.location,signal);
    }
    if(option.kind==='network-mock')return await network(root,project.version,f.action,signal);
    if(option.kind==='storage'){
      const {experiment:e}=await verifyProject(root,explorer,{id:f.id,experiment:option.id,prediction,signal});
      const different=e.verdict==='inconclusive'?null:e.verdict==='different';
      const summary=e.reason?'证据不足：'+e.reason:different?'刷新后不同：'+e.changes.join('、'):'两组刷新后显示相同。';
      const rows=[row('刷新后与点击后比较',e.keptView,e.removedView)];
      if(different)rows.push(row('页面差异','保留该键的页面',e.changes.join('、')+'不同'));
      return {rows,summary,different};
    }
    const {inputs}=plan.experiments.find(e=>e.id===option.id);
    const {text}=await verifyProject(root,explorer,{id:f.id,inputs,signal,prediction:prediction==='change'?'change':'same'});
    // The native runner exposes its verdict and two bounded reports as text.
    // Compare its complete-output verdict, not the possibly truncated previews.
    const [verdict,a,b]=text.split('\n');
    const match=verdict.match(/，输出和退出码(相同|有差异)（/);
    if(match&&a?.startsWith('A 输入 ')&&b?.startsWith('B 输入 ')){
      const different=match[1]==='有差异';
      const rows=[row(option.metric,a.slice(a.indexOf(' → ')+3),b.slice(b.indexOf(' → ')+3))];
      return {different,rows,summary:'输入 '+inputs.join(' / ')+'，输出和退出码'+match[1]+'。'};
    }
  }catch(error){
    signal?.throwIfAborted();
    if(error instanceof V2Error)throw error;
    // Do not forward compiler logs, test output, browser internals or paths.
  }
  return {different:null,rows:[],summary:'隔离对照未取得完整结果，请检查本机工具链、依赖与入口是否可执行。'};
}

// Like observe-browser, keep project-provided JSX build tools out of the
// daemon (and out of the MCP stdio stream).
async function network(root,version,action,signal){
  const allowed=/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|TZ|PROGRAMFILES(?:\(x86\))?|BROWSER_EXE|PLAYWRIGHT_BROWSERS_PATH)$/i;
  const stop=AbortSignal.any([signal,AbortSignal.timeout(90000)].filter(Boolean));
  stop.throwIfAborted();
  const child=fork(new URL('./network-worker.mjs',import.meta.url),[],{
    cwd:root,execPath:nodeExecutable(),execArgv:[],windowsHide:true,detached:process.platform!=='win32',
    stdio:['ignore','ignore','ignore','ipc'],
    env:Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.test(k)))
  });
  const cancel=()=>terminate(child);
  stop.addEventListener('abort',cancel,{once:true});
  try{
    return await new Promise((resolve,reject)=>{
      let report;
      child.once('error',reject);
      child.once('message',data=>{report=data});
      child.once('close',code=>!code&&report?resolve(report):reject(Error('network-trial')));
      child.send({version,action});
    });
  }finally{stop.removeEventListener('abort',cancel)}
}
