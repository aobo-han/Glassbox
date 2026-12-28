import {collectSources,excluded,sourceFile} from './source-files.js';
import {digest,fromFiles} from '../importer/project.js';
import {indexFeatures} from './indexer.js';
import {isNative} from './indexer-native.js';
import {sourceText} from './source-text.js';
import {api} from '../shared.js';

export const choices={reading:'拾页 · 阅读计划',pool:'线程池实验',manyu:'漫屿 · 旅行手记',journey:'山海足迹',self:'Glassbox 自身',game:'跳跃平台'};
export const loadExample=(host,id)=>id==='pool'?api('/api/studio/features/pool'):host.load(id);
export const flatten=feature=>feature.groups.flatMap(group=>group.items);
export const rowsOf=(s,f=s.f)=>s.project.id==='pool'?s.tests.filter(row=>!f||row.overlap):s.tests.filter(row=>row.featureId===s.features[f]?.id);
export const observed=(s,f=s.f)=>s.runs.filter(run=>s.features[f]?.runIds?.includes(run.id));
export const locate=(s,file,line)=>s.features.flatMap((feat,f)=>flatten(feat).map(item=>({item,f})))
  .filter(({item})=>item.file===file&&item.start<=line&&line<=item.end)
  .sort((a,b)=>(b.f===s.f)-(a.f===s.f)||(b.item.focus===line)-(a.item.focus===line))[0];

function poolIndex(project){
 const file='shared-pool.py',lines=project.sources[file].split('\n');
 const line=pattern=>{
   const i=lines.findIndex(l=>l.trim().startsWith(pattern));
   if(i<0)throw Error('线程池样例已变更，请重新核对实验入口。');
   return i+1;
 };
 const at=(key,label,pattern,end,focus)=>({key,file,label,start:line(pattern),end:line(end),focus:line(focus||pattern)});
 const root=at('pool','ThreadPoolExecutor','with ThreadPoolExecutor(workers)','listener.join()');
 const resource=at('resource','共享锁','def trial(','times = {}','resource =');
 const response=at('response','返回状态','task.result(','self.end_headers()');
 return ['搜索','导出'].map((name,f)=>{
   const key=f?'export':'search';
   return {name,id:'pool:'+key,entry:'GET /'+key,groups:[
     {name:'请求入口',items:[at(key,'do_GET()','def do_GET','self.end_headers()','task = pool.submit('+key+')')]},
     {name:'任务执行',items:[f?at('work','export()','def export(', 'times["release"]'):at('access','search()','def search(', 'times["access"]')]},
     {name:'并发控制',items:[root,resource]},
     {name:'返回结果',items:[response]}
   ]};
 });
}

export function session(project,runs=[]){
 const features=project.id==='pool'?poolIndex(project):indexFeatures(project,runs);
 if(!features.length)throw Error('没有可显示的源码。请选择包含文本源码的文件或目录。');
 const storageKey='glassbox.feature-names.'+digest([project.id,project.version]);
 const labels=new Map();
 try{
   for(const [id,name] of JSON.parse(localStorage.getItem(storageKey)||'[]')){
     if(typeof name==='string'&&name.trim())labels.set(id,name.slice(0,32));
   }
 }catch{}
 if(project.id==='reading')features.sort((a,b)=>Number(b.id.startsWith('reading:'))-Number(a.id.startsWith('reading:')));
 const special=project.id==='pool'||(project.id==='reading'&&features[0].id==='reading:submit');
 return {project,features,runs,storageKey,labels,special,tests:[],testError:'',pending:false,
   open:new Set(['0']),f:0,path:[],view:'tree',t:project.id==='pool'?1:2,traceId:null,
   draft:'',history:[],full:false,reply:null,expanded:false};
}

// Unlike webkitdirectory, a directory handle lets us skip caches and dependencies
// before the browser materializes every single file in a large repository.
export async function readDirectory(root){
 const files=[];
 let visited=0;
 async function visit(dir,prefix){
   for await(const handle of dir.values()){
     if(++visited>30000)throw Error('目录项目超过 30,000 项，请选择子目录。');
     const key=prefix+handle.name;
     if(excluded(key))continue;
     if(handle.kind==='directory'){await visit(handle,key+'/');continue}
     if(!sourceFile(key)&&!key.endsWith('.json'))continue;
     const file=await handle.getFile();
     files.push({webkitRelativePath:root.name+'/'+key,name:file.name,size:file.size,text:()=>file.text(),arrayBuffer:()=>file.arrayBuffer()});
   }
 }
 await visit(root,'');
 return readSelection(files,false);
}

// Inspect source without importing, evaluating or transmitting user scripts.
export async function readSelection(files,pack){
 if(!files.length)throw Error('请选择文件。');
 if(pack){
   if(files[0].size>32*1024*1024)throw Error('采集包不能超过 32 MB。');
   const {normalize}=await import('../pack/index.js');
   return normalize(JSON.parse(await files[0].text()));
 }
 const rel=f=>f.webkitRelativePath?.split('/').slice(1).join('/')||f.name;
 const root=files[0].webkitRelativePath?.split('/')[0];
 const entry=files.find(f=>rel(f)==='index.html');
 // A package root may expose a demo HTML page in addition to its server,
 // CLI and tests. Never let that one entry hide the rest of the project.
 const projectRoot=files.some(f=>/^(?:package\.json|pyproject\.toml|Cargo\.toml|go\.mod|pom\.xml)$/.test(rel(f))||/\.(?:test|spec)\.[cm]?js$/i.test(rel(f))&&sourceFile(rel(f)));
 if(root&&entry&&!projectRoot&&!files.some(f=>isNative(rel(f))&&sourceFile(rel(f)))){
   try{return {project:await fromFiles(files,'index.html')}}catch{ /* Unbuildable pages still have readable source. */ }
 }
 const collection=collectSources(),paths=[];
 for(const file of files){
   const key=rel(file);
   if(!sourceFile(key))continue;
   collection.add(key,file.size);
   paths.push([key,file]);
 }
 for(let i=0;i<paths.length;i+=12)await Promise.all(paths.slice(i,i+12).map(async([key,file])=>{
   collection.put(key,isNative(key)&&file.arrayBuffer?sourceText(key,await file.arrayBuffer()):await file.text());
 }));
 const name=root||(paths.length===1?paths[0][0]:paths[0]?.[0]+' 等 '+paths.length+' 个文件');
 return {project:collection.finish(name)};
}
