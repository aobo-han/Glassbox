import {moduleEdges} from './dependencies.js';
import {locations,trialLocations} from './sites.js';
// One explicit save creates one snapshot, including the exact sources used for that run.
let db;
async function set(mode,run){
  if(!db)db=await new Promise((ok,fail)=>{
    const open=indexedDB.open('glassbox-explorations',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('snapshots',{keyPath:'id'});
    open.onsuccess=()=>ok(open.result);
    open.onerror=()=>fail(open.error);
  });
  return new Promise((ok,fail)=>{
    const tx=db.transaction('snapshots',mode);
    const req=run(tx.objectStore('snapshots'));
    tx.oncomplete=()=>ok(req.result);
    tx.onabort=()=>fail(tx.error);
  });
}
export const list=async()=> (await set('readonly',s=>s.getAll())).sort((a,b)=>b.time-a.time);
export const save=entry=>set('readwrite',s=>s.put(entry));
export const remove=id=>set('readwrite',s=>s.delete(id));
// A full-stack snapshot owns its comparisons. Two openings of the same
// version may have identical request numbers but unrelated temporary data.
export function snapshotRuns(snapshot){
  const {project,run,companions=[]}=snapshot;
  if(!project.offline||run.liveSource!=='manual')return [run];
  return [run,...companions.filter(r=>r.liveSource==='manual'&&r.id!==run.id&&
    r.projectId===project.id&&r.version===project.version)].sort((a,b)=>b.time-a.time);
}
export function archivedRun(run){
  const measured=new Set(run.results.map(r=>r.optionId));
  const archivedOptions=(run.archivedOptions||run.options).filter(o=>measured.has(o.id))
    .map(({id,label,metric,before})=>({id,label,metric,before}));
  return {...run,recorded:true,options:[],archivedOptions};
}
export function evidenceOption(run,id){
  return (run.archivedOptions||run.options)?.find(o=>o.id===id);
}
export function versionInfo(project,snapshot){
  const old=snapshot.project;
  if(project.id!==old.id)return '其他项目';
  if(project.version===old.version)return '当前版本';
  const involved=new Set();
  for(const run of snapshotRuns(snapshot))collectFiles(old,run,involved);
  // Include transitive script and data dependencies, even without a separate probe.
  if(old.entry)involved.add(old.entry);
  const edges=moduleEdges(old);
  for(const file of involved){
    for(const edge of edges)if(edge.from===file&&!/\.css$/i.test(edge.to))involved.add(edge.to);
  }
  const affected=[...involved].some(file=>!Object.hasOwn(old.sources,file)||project.sources[file]!==old.sources[file]);
  return affected?'涉及的源码已改动 · 需复验':'版本已变化 · 引用文件未变';
}
function collectFiles(old,run,involved){
  for(const step of run.steps)for(const site of locations(run,step,old))involved.add(site.file);
  for(const entry of run.chat||[]){
    const refs=[...(entry.refs||[]),...(entry.investigation||[]).flatMap(item=>item.refs||[])];
    for(const ref of refs)if(ref.file)involved.add(ref.file);
    for(const other of entry.linked||[])for(const s of other.steps)involved.add(s.file);
  }
  for(const r of run.results||[]){
    for(const site of trialLocations(old,run,r))involved.add(site.file);
    const choice=evidenceOption(run,r.optionId);
    if(choice?.file)involved.add(choice.file);
    for(const trace of [r.steps,r.baseline,r.reopened?.baseline,r.reopened?.variant,r.followup?.baseline,r.followup?.variant]){
      for(const step of trace||[])if(step.file)involved.add(step.file);
    }
  }
}

export function decide(option,expected,result,explain){
  const gap=!['change','same'].includes(expected)||!option?.metric?'缺少预测或观察项':
    result.faithful!==true?'未能核对副本或选中的结果':
    result.before==null||result.after==null?'至少一边缺少实测值':
    option.before!=null&&String(result.before)!==String(option.before)?'基准值与原记录不符':'';
  if(gap){
    explain?.({gap});
    return '证据不足';
  }
  const changed=String(result.before)!==String(result.after);
  const matches=changed===(expected==='change');
  explain?.({changed,matches});
  return matches?'支持':'冲突';
}

export function measurement(candidate,{expected,origin},started,result){
  return {...result,label:candidate.label,metric:candidate.metric,origin,
    optionId:candidate.id,expected,started,time:Date.now(),verdict:decide(candidate,expected,result)};
}
