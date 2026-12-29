import {realpathSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {createWorkspaceState} from './workspace-state.mjs';
import {createGraphBuilder} from './graph-builder.mjs';
import {createCanvasStore} from './canvas-store.mjs';
import {createAttach} from './attach.mjs';
import {experimentOptions,runExperiment} from './experiment.mjs';
import {V2Error} from './errors.mjs';

// HTTP and stdio share one bound root and evidence cache. Never take a root,
// command, or executable from a request.
export function createEngine(input,emit=()=>{}){
  let root;
  try{
    if(resolve(input).startsWith('\\\\'))throw Error();
    root=realpathSync(input);
    if(!statSync(root).isDirectory())throw Error();
  }catch{throw new V2Error(400,'INVALID_ROOT','请选择有效的本机工程目录。')}
  const workspace=createWorkspaceState(root,{onDiff:data=>emit('diff.updated',data)});
  const canvas=createCanvasStore(root);
  const changed=({connected,targetUrl})=>emit('attach.changed',{connected,targetUrl});
  const attach=createAttach({onChange:changed});
  const traces=new Map();
  let previous,builder,running=false;

  function remember(featureId,trace){
    traces.delete(featureId);
    traces.set(featureId,trace);
    if(traces.size>24)traces.delete(traces.keys().next().value);
    previous=undefined;
  }
  const build=state=>createGraphBuilder(state,{traces,options:(id,node)=>experimentOptions(state,id,node)});
  async function read(){
    const state=await workspace.read();
    const {snapshot,project:{version}}=state;
    for(const [id,trace] of traces){
      if((trace.graph?.version??trace.version)!==version)traces.delete(id);
    }
    if(previous!==state){
      builder=build(state);
      previous=state;
    }
    const features=snapshot.features.map(f=>traces.get(f.id)?.graph?{...f,hasRuntimeEvidence:true}:f);
    for(const [id,{graph}] of traces){
      if(!graph||state.features.has(id))continue;
      const locations=graph.nodes.map(n=>n.location).filter(Boolean);
      if(locations.length)features.push({id,category:'action',name:graph.nodes[0].title,entry:locations[0],
        fileCount:new Set(locations.map(l=>l.file)).size,hasRuntimeEvidence:true});
    }
    return {state,builder,snapshot:{...snapshot,features,attachStatus:attach.status()}};
  }
  async function capture(signal){
    const {state}=await read();
    const {traceId,featureId,graph,lanes}=await attach.capture(state,{signal});
    // Waiting for the user's click can span one or more editor saves.
    const latest=await workspace.read();
    signal?.throwIfAborted();
    if(latest.project.version!==graph.version)
      throw new V2Error(409,'STALE_TRACE','抓取期间源码已变化，请在当前版本重新抓取。');
    remember(graph.featureId,{graph,lanes});
    const result={traceId,featureId,graph:build(latest).graph(graph.featureId)};
    emit('trace.captured',result);
    return result;
  }
  async function experiment(body,signal){
    if(body?.confirmed!==true)throw new V2Error(403,'CONFIRMATION_REQUIRED','请先明确确认运行对照实验。');
    if(running)throw new V2Error(409,'EXPERIMENT_BUSY','已有对照实验在运行。');
    running=true;
    try{
      const {state,builder}=await read();
      const {result,lanes}=await runExperiment(state,builder,body,signal);
      if(lanes&&!traces.get(body.featureId)?.graph)remember(body.featureId,{version:result.version,lanes});
      return result;
    }finally{running=false}
  }
  return {root,read,canvas,capture,experiment,watch:()=>workspace.watch(),
    async connect(body){
      const info=await attach.connect(body);
      changed(info);
      return info;
    },
    async disconnect(){
      await attach.disconnect();
      const info=attach.status();
      changed(info);
      return info;
    },
    async close(){
      workspace.close();
      await attach.disconnect();
    }
  };
}
