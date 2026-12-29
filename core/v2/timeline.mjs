import {listExplorations,loadExploration} from '../explore-history.mjs';
import {digest} from '../../studio/digest.js';

// The existing CLI history stores the reporter's *display* rows. Only accept
// its timestamped form. Neither event order nor test duration gives us spans.
function fromHistory(row){
  if(typeof row!=='string')return;
  const match=row.match(/^进程 (\d+) · (?:Worker (\d+)|主线程) · ([\d.]+)–([\d.]+) ms · (.+)$/);
  if(!match)return;
  const [,pid,threadId,start,end,label]=match;
  const pos=label.match(/^(.+):(\d+)$/);
  return {pid,threadId:Number(threadId||0),start:Number(start),end:Number(end),
    file:pos?.[1]||label,site:pos&&{file:pos[1],line:Number(pos[2])}};
}

function testLanes(rows,project){
  const lanes=[];
  for(const row of rows){
    const value=typeof row==='string'?fromHistory(row):row;
    if(!value)continue;
    const {pid,threadId,start,end,file,site}=value;
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<start||
      !Number.isSafeInteger(threadId)||threadId<0||!Object.hasOwn(project.sources,file))continue;
    const name='进程 '+pid+' · '+(threadId?'Worker '+threadId:'主线程');
    const span={id:digest([name,start,end,file]),label:file,startMs:start,endMs:end};
    if(site&&Object.hasOwn(project.sources,site.file)&&Number.isSafeInteger(site.line)&&site.line>0)
      span.location={file:site.file,line:site.line};
    lanes.push({name,kind:threadId?'worker':'main',spans:[span]});
  }
  return lanes;
}

export function timelines({root,project,explorer}){
  let saved;
  function history(){
    const result=new Map();
    if(!root)return result;
    let entries;
    try{entries=listExplorations(root,explorer)}catch{return result}
    for(const row of entries){
      if(row.historical||row.stale||row.kind!=='node')continue;
      try{
        const record=loadExploration(root,explorer,row.key);
        if(record?.draft||!record?.id||result.has(record.id)||record.version!==project.version)continue;
        const threads=record.result?.threads;
        if(Array.isArray(threads)&&threads.length)result.set(record.id,testLanes(threads,project));
      }catch{ /* An unreadable optional record must not break the static graph. */ }
    }
    return result;
  }
  return (feature,trace)=>{
    if(trace?.lanes?.length){
      if(trace.lanes.every(l=>Array.isArray(l.spans)))return trace.lanes;
      return testLanes(trace.lanes,project);
    }
    saved??=history();
    return saved.get(feature?.id)||[];
  };
}
