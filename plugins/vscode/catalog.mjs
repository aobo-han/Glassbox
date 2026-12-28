import {parentPort,workerData} from 'node:worker_threads';
import {readWorkspace} from '../../core/workspace.mjs';
import {createExplorer} from '../../core/explorer.mjs';
import {digest} from '../../studio/digest.js';
import {verificationPlan,verifyProject,saveExploration,loadExploration,forgetExploration} from '../../core/explore-actions.mjs';
import {flowPlan,createFlow} from '../../core/observe-flow.mjs';

// Keep indexing and verification off the Extension Host event loop.
// The webview may pick a feature/line, never a folder or command to run.
const {root,buffers}=workerData;
const project=readWorkspace(root);
for(const {file,text} of buffers){
  if(Object.hasOwn(project.sources,file))project.sources[file]=text;
}
if(buffers.length)project.version=digest(project.sources);
const ex=createExplorer(project);
const continuous=flowPlan(root,ex);
const keys=new Map(ex.features.map(f=>[f.id,f]));
const files=new Map();
const get=(file,line)=>{
  if(!Object.hasOwn(project.sources,file)||!Number.isInteger(line)||line<1)throw Error('位置已失效。');
  if(!files.has(file))files.set(file,project.sources[file].split('\n'));
  const text=files.get(file)[line-1];
  if(text===undefined)throw Error('位置已失效。');
  return text;
};
const brief=({id,name,entry,display,action})=>({id,name:display||name,entry,
  observable:!!action&&verificationPlan(ex,id).kind==='browser'});
function page(query='',offset=0,id){
  const f=id&&keys.get(id);
  if(id&&!f)throw Error('这个功能已变化，请重新查找。');
  const all=ex.search(query);
  const start=Math.max(0,Math.min(Math.trunc(offset)||0,Math.floor((all.length-1)/12)*12));
  const feature=f?{...brief(f),groups:f.groups.map(g=>({name:g.name,items:g.items.map(i=>({
    file:i.file,focus:i.focus,column:i.column,label:i.label,code:get(i.file,i.focus).trim().slice(0,180)
  }))}))}:undefined;
  if(f?.id.startsWith('js:')){
    const path=ex.path(f);
    if(path.length)feature.groups.splice(1,0,{name:'候选调用路径',open:true,items:path});
  }
  let saved,warning;
  try{
    const record=loadExploration(root,ex);
    if(record)saved={savedAt:record.savedAt,stale:record.stale};
  }catch(e){warning=e.message}
  return {name:project.name,version:project.version,query,offset:start,total:all.length,warning,
    entries:all.slice(start,start+12).map(brief),feature,plan:verificationPlan(ex,id),flowPlan:continuous,saved};
}

let abort,verification,flow,closing;
async function respond(m,seq){
  switch(m.type){
    case 'catalog':return page(m.query,m.offset,m.id);
    case 'structure':return ex.structure(m.id,m.position);
    case 'question':return ex.answer(m.question,m.id,m.position,m.result);
    case 'locate':{
      const code=get(m.file,m.line);
      const id=m.featureId||m.id||(m.hasResult?undefined:ex.at(m.file,m.line,m.column)?.id);
      const feature=keys.get(id);
      const owner=feature?.groups.flatMap(g=>g.items).find(i=>i.file===m.file&&
        i.start<=m.line&&m.line<=i.end&&(i.kind!=='call'||i.focus===m.line));
      return {version:digest(project.sources[m.file]),label:owner?.label,code:code.trim().slice(0,180),
        state:id&&id!==m.id?page('',0,id):undefined};
    }
    case 'save':return saveExploration(root,ex,m);
    case 'resume':{
      const saved=loadExploration(root,ex);
      if(!saved||saved.stale)throw Error('没有与当前源码一致的进度。');
      const id=saved.id??(saved.file&&!saved.result?ex.at(saved.file,saved.line,saved.column)?.id:undefined);
      const state=page('',0,id);
      if(saved.file)state.position={file:saved.file,line:saved.line,column:saved.column};
      if(saved.question){
        state.asked=saved.question;
        state.questionPosition=saved.questionPosition||state.position||{};
        state.answer=ex.answer(saved.question,id,state.questionPosition,saved.result);
      }
      if(saved.result)state.result=saved.result;
      return {state,question:saved.question||'',file:saved.file,line:saved.line,column:saved.column};
    }
    case 'forget':return forgetExploration(root);
    case 'startFlow':
      if(!continuous||flow||abort)throw Error('当前不能开始连续观察。');
      flow=createFlow(root,ex,progress=>parentPort.postMessage({seq,progress}));
      return flow.step();
    case 'stepFlow':
      if(!flow)throw Error('连续观察已结束。');
      return flow.step({id:m.actionId,value:m.value});
    case 'cancel':{
      abort?.abort();
      if(flow)closing=flow.close();
      flow=undefined;
      await closing;
      await verification?.catch(()=>{});
      return;
    }
    case 'verify':
      if(abort||flow)throw Error('正在验证，请等待完成。');
      abort=new AbortController();
      verification=verifyProject(root,ex,{...m,signal:abort.signal});
      try{return await verification}
      finally{abort=verification=null}
  }
}
parentPort.on('message',async({seq,msg})=>{
  try{parentPort.postMessage({seq,value:await respond(msg,seq)})}
  catch(error){parentPort.postMessage({seq,error:error.message})}
});
