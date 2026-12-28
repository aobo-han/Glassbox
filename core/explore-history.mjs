import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join,resolve,posix} from 'node:path';
import {mkdirSync,readdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {isNative} from '../studio/features/source-files.js';
import {scanImports} from '../studio/features/module-graph.js';

// Immutable entries let the editor and terminal save concurrently. The original
// single checkpoint stays readable in place until explicitly deleted.
const sha=value=>createHash('sha256').update(value).digest('hex');
function store(root){
  const dir=process.env.GLASSBOX_EXPLORATIONS_DIR||join(homedir(),'.glassbox','explorations');
  const path=resolve(root);
  const base=join(dir,sha(process.platform==='win32'?path.toLowerCase():path));
  return {dir:base,legacy:base+'.json'};
}
const namePattern=/^\d{13}-[a-f0-9-]{36}\.json$/;
function entries(root){
  const {dir,legacy}=store(root);
  let names=[];
  try{names=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&namePattern.test(f.name)).map(f=>f.name)}
  catch(e){if(e.code!=='ENOENT')throw Error('无法打开本机探索记录目录。')}
  const files=names.sort().reverse().map(name=>({key:name.slice(0,-5),path:join(dir,name)}));
  files.push({key:'legacy',path:legacy});
  return files;
}
function read({path}){
  let data;
  try{data=JSON.parse(readFileSync(path,'utf8'))}
  catch(e){if(e.code==='ENOENT')return null;throw Error('无法读取这条本机记录，请检查文件。')}
  const validItems=items=>Array.isArray(items)&&items.every(s=>s&&typeof s==='object');
  if(!data?.version||!data.savedAt||
    data.evidenceFiles!=null&&(!Array.isArray(data.evidenceFiles)||data.evidenceFiles.some(f=>typeof f!=='string'))||
    data.result&&(!validItems(data.result.sites)||typeof data.result.text!=='string'||
      data.result.others!=null&&!validItems(data.result.others))||
    [data.anchor?.name,data.file,data.question,data.id].some(s=>s!=null&&typeof s!=='string'))
    throw Error('记录格式不正确。');
  return data;
}

// Store hashes of evidence, never a second copy of the project's source. The
// scope includes callers, tests and observed positions as well as the entry.
const snapshots=new WeakMap();
function fingerprint(project,file){
  if(!Object.hasOwn(project.sources,file))return;
  if(!snapshots.has(project))snapshots.set(project,new Map());
  const cache=snapshots.get(project);
  if(!cache.has(file))cache.set(file,sha(project.sources[file]));
  return cache.get(file);
}
const origin=f=>f.groups[0].items[0];
function references(ex,feature,record){
  const {sources}=ex.project;
  const files=new Set();
  function add(file){
    if(file&&Object.hasOwn(sources,file))files.add(file);
  }
  add(record.file);
  add(record.questionPosition?.file);
  if(feature){
    add(feature.action?.entry);
    for(const group of feature.groups)for(const site of group.items)add(site.file);
    if(isNative(origin(feature).file)){
      for(const owner of ex.features){
        if(owner.groups.some(g=>g.items[0]?.kind==='call'&&g.items[1]===origin(feature)))add(origin(owner).file);
      }
    }
  }
  const direct=[record.file,record.questionPosition?.file,feature&&origin(feature).file];
  if(record.question&&!record.draft){
    const reply=ex.answer(record.question,record.id,record.questionPosition,record.result);
    for(const site of reply.sites){add(site.file);direct.push(site.file)}
  }
  for(const site of record.result?.sites||[]){add(site.file);direct.push(site.file)}
  for(const site of record.result?.others||[])add(site.file);
  const trial=record.result?.experiment;
  if(trial?.kind==='reload'&&Array.isArray(trial.resources)){
    for(const file of trial.resources)if(typeof file==='string')add(file);
  }
  // Keep direct evidence separate from transitive imports. Importing the
  // same utility should not group otherwise unrelated explorations.
  const evidenceFiles=[...new Set(direct)].filter(file=>files.has(file));
  for(const file of files){
    if(/\.[cm]?js$/i.test(file)){
      for(const edge of scanImports(sources,file))add(edge.to);
    }else if(isNative(file)){
      for(const m of sources[file].matchAll(/^\s*#\s*include\s*"([^"\r\n]+)"/gm)){
        add(posix.join(posix.dirname(file),m[1].replaceAll('\\','/')));
      }
    }
  }
  return {evidenceFiles,references:Object.fromEntries([...files].map(file=>[file,fingerprint(ex.project,file)]))};
}

function summary(ex,key,data){
  const {version,savedAt,question,id,result,anchor}=data;
  const historical=ex.project.version!==version;
  const changedFiles=[];
  const files=Object.keys(data.references||{});
  if(historical)for(const file of files){
    if(fingerprint(ex.project,file)!==data.references[file])changedFiles.push(file);
  }
  const feature=id&&ex.features.find(f=>f.id===id);
  const missing=id&&(!feature||(anchor&&feature.name!==anchor.name));
  const stale=historical&&(!files.length||changedFiles.length>0||!!missing);
  const status=!historical?'同版记录':!stale?'引用文件未变 · 历史记录':
    changedFiles.length?'相关源码已变化 · 需复验':'无法确认原位置 · 需复验';
  const kind=result?.kind||(result?'verification':'source');
  const title=anchor?.name||(!historical&&feature?.name)||data.file||
    (kind==='flow'?'连续观察':result?'项目验证':'源码提问');
  return {key,title,savedAt,question,version,stale,historical,changedFiles,status,hasResult:!!result,kind};
}

// The directory view requests summaries on each search. Cache only metadata
// of immutable entries, keyed by snapshot; the file list remains live.
const lists=new WeakMap();
export function listExplorations(root,ex){
  if(!lists.has(ex))lists.set(ex,new Map());
  const cache=lists.get(ex),rows=[];
  for(const item of entries(root)){
    let row=cache.get(item.path);
    if(!row){
      try{
        const data=read(item);
        if(!data)continue;
        row={...summary(ex,item.key,data),evidenceFiles:data.evidenceFiles||[]};
        if(item.key!=='legacy')cache.set(item.path,row);
      }catch{
        row={key:item.key,title:'无法读取的记录',status:'记录损坏',changedFiles:[],stale:true,historical:true};
      }
    }
    rows.push(row);
  }
  const byFile=new Map();
  for(const {key,evidenceFiles=[]} of rows)for(const file of evidenceFiles){
    if(!byFile.has(file))byFile.set(file,new Set());
    byFile.get(file).add(key);
  }
  return rows.map(({evidenceFiles=[],...row})=>{
    const related=new Set();
    for(const file of evidenceFiles)for(const key of byFile.get(file))if(key!==row.key)related.add(key);
    return {...row,relatedKeys:[...related]};
  });
}
export function loadExploration(root,ex,key){
  const item=entries(root).find(row=>key===undefined||row.key===key);
  if(!item)return null;
  const data=read(item);
  if(!data)return null;
  const info=summary(ex,item.key,data);
  if(info.stale){
    const anchor=data.anchor;
    const matches=anchor?ex.features.filter(f=>f.name===anchor.name&&origin(f).file===anchor.file&&
      origin(f).kind===anchor.kind):[];
    // Never pass stale file/line/feature IDs to navigation or execution.
    return {...info,previousText:data.result?.text,candidateId:matches.length===1?matches[0].id:undefined};
  }
  const {id,questionPosition,file,line,column,result}=data;
  if(info.historical&&result){
    result.historicalVersion=data.version;
    result.text='历史结果 · 引用文件未变，尚未在当前版本复验。\n'+result.text;
  }
  // A question typed into the editor but never submitted is a draft. An
  // older client may have saved a different feature name beside a result.
  const selected=!data.draft&&result&&data.question&&
    ex.answer(data.question,id,questionPosition,info.historical?undefined:result).featureId;
  const draft=data.draft||!!(selected&&selected!==id);
  return {...info,id,questionPosition,file,line,column,result,draft};
}

export function forgetExploration(root,key){
  // Only unlink locally enumerated record files. Never interpret a key from
  // the terminal/webview as a path, even for a missing or invalid record.
  const keys=key===undefined?null:new Set(Array.isArray(key)?key:[key]);
  for(const item of entries(root)){
    if(!keys||keys.has(item.key))rmSync(item.path,{force:true});
  }
}

export function appendExploration(root,ex,{id,question,questionPosition,file:source,line,column,result,draft}){
  if(result?.historicalVersion)throw Error('历史结果不能保存为本版实测，请先重新验证。');
  const feature=id&&ex.features.find(f=>f.id===id);
  if(id&&!feature)throw Error('功能已变化，请刷新后再保存。');
  if(result?.kind==='flow'){
    // Persist only the display report, never form data or replayable actions.
    const fields=['kind','label','file','line','column','step','method','path','reload','resource',
      'op','table','before','after','added','removed','updated'];
    const location=site=>Object.fromEntries(fields.filter(k=>Object.hasOwn(site,k)).map(k=>[k,site[k]]));
    result={kind:'flow',text:result.text,sites:result.sites.map(location),
      others:(result.others||[]).map(location),threads:[]};
  }
  const anchor=feature?{name:feature.name,file:origin(feature).file,kind:origin(feature).kind}:undefined;
  // Keep successive quick saves in order even on a coarse system clock.
  const newest=entries(root)[0].key;
  const now=Math.max(Date.now(),newest==='legacy'?0:Number(newest.slice(0,13))+1);
  const record={version:ex.project.version,savedAt:new Date(now).toISOString(),id,anchor,
    question:question?.slice(0,600),draft:!!draft,questionPosition,file:source,line,column,result};
  Object.assign(record,references(ex,feature,record));
  const {dir}=store(root);
  mkdirSync(dir,{recursive:true,mode:0o700});
  const key=now+'-'+randomUUID(),file=join(dir,key+'.json'),tmp=file+'.tmp';
  try{
    writeFileSync(tmp,JSON.stringify(record),{mode:0o600,flag:'wx'});
    renameSync(tmp,file);
  }finally{rmSync(tmp,{force:true})}
  return summary(ex,key,record);
}
