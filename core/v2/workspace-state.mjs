import {watch as watchFiles} from 'node:fs';
import {basename,resolve} from 'node:path';
import {readWorkspace} from '../workspace.mjs';
import {createExplorer} from '../explorer.mjs';
import {digest} from '../../studio/digest.js';
import {scanImports} from '../../studio/features/module-graph.js';
import {excluded} from '../../studio/features/source-files.js';
import {readDiff} from './git-diff.mjs';

function sourceProject(root){
  try{return readWorkspace(root)}
  catch(error){
    // An empty project, or one whose last source was just deleted, still
    // has a usable Git status and a canvas.
    if(!error.message.startsWith('没有可读源码'))throw error;
    const name=basename(root);
    return {id:'source-'+digest([name,[]]),name,sources:{},version:digest({}),sourceOnly:true};
  }
}

function categoryOf(f,event){
  if(f.category==='api')return 'route';
  if(f.category==='action'||/^(?:click|change|submit|input|reset|keydown|keyup)$/.test(event))return 'action';
  return f.category==='event'&&event!=='function'?'job':'module';
}

function indexProject(project){
  const explorer=createExplorer(project),features=new Map(),ids=new Map(),counts=new Map();
  const summaries=explorer.features.map(f=>{
    const items=f.groups.flatMap(g=>g.items);
    const {file,focus:line,column,end:endLine,label}=items[0];
    const event=f.entry.split(' · ')[1]||'',category=categoryOf(f,event);
    // The old index uses offsets in its IDs. Keep those internally for
    // explorer calls, but do not move pins when a line is inserted above.
    const name=event==='function'?label.split('(')[0]:f.name;
    const key=digest([file,category,event,name]);
    const ordinal=(counts.get(key)||0)+1;
    counts.set(key,ordinal);
    const id='f-'+key+(ordinal>1?'-'+ordinal:'');
    features.set(id,f);
    ids.set(f,id);
    return {id,name:f.name,category,entry:{file,line,column,endLine,symbol:label},
      fileCount:new Set(items.map(i=>i.file)).size,hasRuntimeEvidence:false};
  });
  return {explorer,features,ids,summaries,project};
}

export function overlappingHunks(hunks,item){
  const start=item.start??item.line,end=item.end??item.endLine??start;
  // A pure deletion is anchored *after* its surviving predecessor in -U0.
  return (hunks.get(item.file)||[]).filter(h=>h.added.length
    ?h.start<=end&&h.start+h.added.length>start
    :h.start>=start&&h.start<end);
}

// Removed modules no longer have symbols in the live explorer. Resolve only
// surviving static import/export statements against a temporary path set:
// a missing module prevents the importing module from loading at all.
function missingImports(sources,hunks){
  const removed=[...hunks.keys()].filter(file=>!Object.hasOwn(sources,file)&&/\.[cm]?js$/i.test(file));
  const missing=new Map();
  if(!removed.length)return missing;
  const names=removed.map(file=>basename(file));
  const paths={...sources,...Object.fromEntries(removed.map(file=>[file,'']))};
  for(const [file,source] of Object.entries(sources)){
    if(!/\.[cm]?js$/i.test(file)||!names.some(name=>source.includes(name)))continue;
    const lost=scanImports(paths,file).filter(s=>s.kind!=='import()'&&!Object.hasOwn(sources,s.to));
    if(lost.length)missing.set(file,lost.map(s=>s.to));
  }
  return missing;
}

function impact(f,{hunks,addedFiles},missing){
  const files=new Set(),hits=new Set(),first=f.groups[0].items[0];
  const handler=first.label.split(' → ')[1];
  let status='impacted';
  for(const group of f.groups)for(const item of group.items){
    for(const path of missing.get(item.file)||[]){
      files.add(path);
      for(const hunk of hunks.get(path))hits.add(hunk);
    }
    for(const hunk of overlappingHunks(hunks,item)){
      hits.add(hunk);
      files.add(item.file);
      if(group===f.groups[0]||handler&&item.file===first.file&&item.label.startsWith(handler+'(')){
        if(addedFiles.has(first.file)||item===first&&!hunk.removed.length&&
          hunk.start<=first.start&&hunk.start+hunk.added.length>first.end)status='added';
        else if(status!=='added')status='modified';
      }
    }
  }
  if(hits.size)return {status,changedFiles:[...files].sort(),hunkCount:hits.size};
}

export function createWorkspaceState(input,{onDiff=()=>{}}={}){
  const root=resolve(input);
  const watchers=new Map();
  let index,current,pending,pendingAt,timer,watching=false,generation=0;

  function schedule(){
    generation++;
    current=null;
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      const at=generation;
      try{
        const {snapshot:{dirtyFiles,features}}=await read();
        if(watching&&at===generation)onDiff({dirtyFiles,
          affectedFeatureIds:features.filter(f=>f.diff).map(f=>f.id),timestamp:Date.now()});
      }catch{/* A transient rename may make the project unreadable until the next event. */}
    },180);
    timer.unref();
  }

  function listen(dir,git=false){
    if(!watching||watchers.has(dir))return;
    try{
      const watcher=watchFiles(dir,{recursive:true,persistent:false},(_,file)=>{
        if(!watching)return;
        const path=file?.replaceAll('\\','/');
        if(!path||(git?/^(?:HEAD|index|packed-refs|refs\/.*(?<!\.lock))$/.test(path):
          !excluded(path)||path==='.git'||path==='.gitignore'))schedule();
      });
      watchers.set(dir,watcher);
      watcher.on('error',()=>{watcher.close();watchers.delete(dir);current=null});
    }catch{/* The unobserved workspace remains readable via explicit requests. */}
  }

  async function refresh(){
    const at=generation;
    const project=sourceProject(root);
    if(index?.project.version!==project.version)index=indexProject(project);
    const diff=await readDiff(root,project.sources);
    for(const path of diff.gitDirs)listen(resolve(path),true);
    const missing=missingImports(project.sources,diff.hunks);
    const features=index.summaries.map(summary=>{
      const change=impact(index.features.get(summary.id),diff,missing);
      return change?{...summary,diff:change}:summary;
    });
    const snapshot={rootName:project.name,version:project.version,dirtyFiles:diff.dirtyFiles,
      ...(diff.branch?{branch:diff.branch}:{}),features,attachStatus:{connected:false}};
    const state={root,...index,snapshot,hunks:diff.hunks,addedFiles:diff.addedFiles};
    if(at===generation&&watchers.has(root))current=state;
    return state;
  }

  function read(){
    if(current)return Promise.resolve(current);
    // An edit during a Git subprocess invalidates that in-flight read, too.
    if(pending)return pendingAt===generation?pending:pending.then(read,read);
    pendingAt=generation;
    pending=refresh().finally(()=>{pending=null});
    return pending;
  }
  function watch(){
    if(watching)return;
    watching=true;
    listen(root);
    read().catch(()=>{});
  }
  function close(){
    watching=false;
    generation++;
    clearTimeout(timer);
    for(const w of watchers.values())w.close();
    watchers.clear();
    current=null;
  }
  return {read,watch,close};
}
