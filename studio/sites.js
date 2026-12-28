const lineCache=new WeakMap();
// A shorter observation can mean we lost the rest of the stack. Only a
// mismatch at a depth seen on both sides establishes different callers.
export function compareCallers(left=[],right=[]){
  if(left.some((v,i)=>right[i]&&(v.file!==right[i].file||v.line!==right[i].line)))return 'different';
  return left.length===right.length?'same':'incomplete';
}
function present(sources,{file,line}){
  if(!sources||!Object.hasOwn(sources,file)||typeof sources[file]!=='string')return false;
  if(!lineCache.has(sources))lineCache.set(sources,new Map());
  const files=lineCache.get(sources);
  if(files.get(file)?.text!==sources[file])files.set(file,{text:sources[file],lines:sources[file].split('\n')});
  return !!files.get(file).lines[line-1]?.trim();
}

function valid(site){
  return typeof site?.file==='string'&&!!site.file&&Number.isInteger(site.line)&&site.line>0;
}

// Preserve depth (including recursion) for comparisons and questions. Stop at
// the first unknown frame, just as the original browser observation does.
export function callers(project,run,step){
  if(project&&(project.id!=='self'||!project.version||project.version!==run?.version))return [];
  if(run?.projectId!=='self'||run.action!=='gesture'||!Array.isArray(step?.via))return [];
  const known=site=>valid(site)&&(!project||
    /^studio\/(?:[\w-]+\/)*[\w-]+\.js$/.test(site.file)&&present(project.sources,site));
  if(!known(step))return [];
  const sites=[];
  for(const site of step.via.slice(0,5)){
    if(!known(site))break;
    sites.push({file:site.file,line:site.line});
  }
  return sites;
}

// A caller is evidence about the path to a step, not an extra step. Keep the
// direct site first when a recursive stack visits it again.
export function locations(run,step,project){
  const result=[];
  if(valid(step))result.push({file:step.file,line:step.line,caller:false});
  for(const {file,line} of callers(project,run,step)){
    if(!result.some(s=>s.file===file&&s.line===line))result.push({file,line,caller:true});
  }
  return result;
}

// The source viewer, operation graph and module view all use the same joins.
// A shared line can lead to several writes in one operation. Keep those writes
// separate while counting the operation just once.
export function indexRecords(project,runs){
  const files=new Map(),operations=[],seen=new Set();
  for(const run of runs){
    if(!run?.id||seen.has(run.id)||run.version&&run.version!==project.version||
        run.projectId&&run.projectId!==project.id)continue;
    seen.add(run.id);
    const op={run,files:new Map(),n:operations.length};
    for(const [index,step] of run.steps.entries()){
      for(const {file,line,caller} of locations(run,step,project)){
        if(!Object.hasOwn(project.sources,file))continue;
        if(!files.has(file))files.set(file,{file,n:files.size,ops:[],lines:new Map()});
        const node=files.get(file);
        if(!op.files.has(file)){
          op.files.set(file,[]);
          node.ops.push(op);
        }
        const hit={op,index,step,line,caller};
        op.files.get(file).push(hit);
        if(!node.lines.has(line))node.lines.set(line,{line,hits:[],ops:new Set()});
        const row=node.lines.get(line);
        row.hits.push(hit);
        row.ops.add(op);
      }
    }
    if(op.files.size)operations.push(op);
  }
  return {files,operations};
}

// Cross-click evidence is about direct writes. A shared caller can dispatch
// several unrelated updates; a trial is not another click in the workbench.
export function relatedUpdates(project,run,saved){
  const observed=r=>r?.projectId==='self'&&r.version===project.version&&
    r.action==='gesture'&&r.id&&Array.isArray(r.steps);
  if(project.id!=='self'||!project.version||!observed(run))return [];
  const others=saved.filter(s=>s.project?.id==='self'&&s.project.version===project.version&&
    observed(s.run)&&s.run.id!==run.id).map(s=>s.run);
  if(!others.length)return [];
  const {operations}=indexRecords(project,[run,...others]);
  function writes(op){
    const groups=new Map();
    for(const hits of op.files.values())for(const {step,index,caller} of hits){
      const area=step.values?.区域,attribute=step.values?.属性;
      if(caller||step.kind!=='dom'||!area||!attribute||!valid(step)||!present(project.sources,step))continue;
      const key=JSON.stringify([step.file,step.line,area,attribute]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push({step,index,via:callers(project,op.run,step)});
    }
    return groups;
  }
  if(operations[0]?.run!==run)return [];
  const here=writes(operations[0]);
  return operations.slice(1).map(op=>{
    const there=writes(op),common=[];
    for(const [key,left] of here){
      const right=there.get(key);
      if(!right)continue;
      // Repeated writes (for instance unselect + select) have no unique
      // pairing. Keep every hit visible rather than comparing by ordinal.
      const route=left.length===1&&right.length===1&&left[0].via.length&&right[0].via.length
        ?compareCallers(left[0].via,right[0].via):null;
      common.push({left,right,route});
    }
    const unmatched=(a,b)=>[...a].flatMap(([k,hits])=>b.has(k)?[]:hits);
    return {other:op.run,common,hereOnly:unmatched(here,there),thereOnly:unmatched(there,here)};
  }).sort((a,b)=>b.common.length-a.common.length);
}

// A line observed only in a replica is not an extra step in the original
// action. Keep concrete traces, measured cells and intervention sites apart.
export function trialLocations(project,run,result){
  const evidence=[];
  const option=run.options?.find(o=>o.id===result.optionId);
  const add=(site,item)=>{
    if(valid(site)&&present(project.sources,site))
      evidence.push({file:site.file,line:site.line,...item});
  };
  function trace(list,side,phase){
    if(!Array.isArray(list))return;
    list.forEach((step,index)=>{
      if(!step)return;
      for(const site of locations(run,step,project)){
        // A changed read can be held constant in both copies of a later
        // calculation trial. Its skip marker is not a second intervention.
        const replacement=!site.caller&&phase==='当场'&&side==='改动'&&step.kind==='skip';
        const tested=replacement&&!option?.calculation&&!option?.under;
        add(site,{kind:'step',phase,side,index,step,caller:site.caller,tested});
      }
    });
  }
  // Some adapters retain only the modified trace. Never substitute
  // run.steps for an unrecorded baseline, even when the outcome matches.
  trace(result.baseline,'基准','当场');
  trace(result.steps,'改动','当场');
  for(const [pair,phase] of [[result.reopened,'重开后'],[result.followup,'重开再选后']]){
    trace(pair?.baseline,'基准',phase);
    trace(pair?.variant,'改动',phase);
  }
  for(const [index,row] of (result.rows||[]).entries()){
    const phase=row.phase||'实测表';
    add(row.left,{kind:'cell',phase,side:'基准',index,name:row.name,value:row.before});
    add(row.right,{kind:'cell',phase,side:'改动',index,name:row.name,value:row.after});
  }
  // The selected source is an experiment condition, not evidence that
  // both replicas executed that line (it might even be skipped).
  if(option?.file)add(option,{kind:'condition',name:'所选改动',tested:true});
  if(option?.under){
    add(option.under.fixed,{kind:'condition',name:'固定项'});
    add(option.under.extra,{kind:'condition',name:'试验项',tested:true});
  }
  return evidence;
}

export function indexTrials(project,runs){
  const files=new Map(),seen=new Set();
  for(const run of runs){
    if(!run?.id||seen.has(run.id)||run.projectId!==project.id||run.version!==project.version)continue;
    seen.add(run.id);
    for(const result of run.results||[]){
      for(const entry of trialLocations(project,run,result)){
        const {file,line}=entry;
        if(!files.has(file))files.set(file,new Map());
        const lines=files.get(file);
        if(!lines.has(line))lines.set(line,new Map());
        const trials=lines.get(line);
        if(!trials.has(result))trials.set(result,{run,result,entries:[]});
        trials.get(result).entries.push(entry);
      }
    }
  }
  return files;
}
