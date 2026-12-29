import {lstatSync,mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,posix} from 'node:path';
import {parentPort,workerData,Worker} from 'node:worker_threads';
import {readWorkspace} from '../workspace.mjs';
import {isTest,runWorkspaceTests} from '../workspace-tests.mjs';

// The existing runner passes TZ to its child processes. Give it a private
// environment rather than changing the daemon's clock or rewriting imports.
if(workerData?.trial===import.meta.url){
  const {root,version,files}=workerData;
  const controller=new AbortController();
  parentPort.once('message',()=>controller.abort());
  try{
    const {cases,lanes}=await runWorkspaceTests(root,version,controller.signal,files);
    parentPort.postMessage({cases,lanes});
  }finally{parentPort.close()}
}

function snapshotFiles({root,project:{sources}}){
  const files=new Map(Object.entries(sources)),dirs=new Set(['.']);
  for(const file of files.keys()){
    if(/[\\:\0]/.test(file)||file.split('/').some(p=>!p||p==='.'||p==='..'))throw Error();
    for(let dir=posix.dirname(file);!dirs.has(dir);dir=posix.dirname(dir))dirs.add(dir);
  }
  // Retain only package scope and module format, never scripts, environment
  // files, dependencies or a symlink back to the running application.
  for(const dir of dirs)if(!lstatSync(join(root,dir)).isDirectory())throw Error();
  for(const dir of dirs){
    const file=posix.join(dir,'package.json'),path=join(root,file);
    const stat=lstatSync(path,{throwIfNoEntry:false});
    if(!stat)continue;
    if(!stat.isFile()||stat.size>1024*1024)throw Error();
    const {type}=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
    files.set(file,JSON.stringify(type==='module'||type==='commonjs'?{type}:{}));
  }
  return files;
}

function revert(text,{start,added,removed}){
  const lines=text.split('\n'),from=start-1;
  if(!Number.isSafeInteger(from)||from<0||!added.length||
     !added.every((line,i)=>line===lines[from+i]))throw Error();
  return [...lines.slice(0,from),...removed,...lines.slice(from+added.length)].join('\n');
}

async function measure(snapshot,files,tz,signal){
  signal?.throwIfAborted();
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox-node-'));
  const root=temp.path,local=join(root,'.local');
  mkdirSync(local);
  for(const [file,text] of snapshot){
    const path=join(root,file);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,text,{flag:'wx'});
  }
  const allowed=/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|LANG|TZ)$/i;
  const inherited=Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.test(key)));
  const env={...inherited,HOME:local,USERPROFILE:local,APPDATA:local,LOCALAPPDATA:local,
    TMP:local,TEMP:local,TMPDIR:local};
  if(tz)env.TZ=tz;
  const version=readWorkspace(root).version;
  const worker=new Worker(new URL(import.meta.url),{execArgv:[],env,
    workerData:{trial:import.meta.url,root,version,files}});
  const cancel=()=>worker.postMessage('abort');
  signal?.addEventListener('abort',cancel,{once:true});
  try{
    return await new Promise((resolve,reject)=>{
      let result;
      worker.once('message',data=>{result=data});
      worker.once('error',reject);
      worker.once('exit',code=>!code&&result?resolve(result):reject(Error()));
    });
  }finally{signal?.removeEventListener('abort',cancel)}
}

function indexed(cases){
  const entries=new Map();
  for(const row of cases){
    const key=JSON.stringify([row.file,row.line,row.label]);
    if(entries.has(key)||!['pass','fail','skip'].includes(row.status)||
      /初始化失败：|测试进程异常结束|单项测试超时|cannot find (module|package)|\b(ENOENT|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b/i.test(row.error))throw Error();
    entries.set(key,row);
  }
  return entries;
}

export async function nodeTrial(state,plan,hunk,location,signal){
  try{
    const before=snapshotFiles(state),after=new Map(before);
    const files=plan.files??[...before.keys()].filter(file=>isTest(file,before.get(file)));
    if(!files.length||files.some(file=>!before.has(file)||!isTest(file,before.get(file))))throw Error();
    if(hunk){
      const {file}=location;
      if(files.includes(file))throw Error();
      before.set(file,revert(before.get(file),hunk));
    }
    const a=await measure(before,files,hunk?null:'UTC',signal);
    const b=await measure(after,files,hunk?null:'Asia/Shanghai',signal);
    const left=indexed(a.cases),right=indexed(b.cases);
    if(left.size!==right.size||![...a.cases,...b.cases].some(c=>c.status==='pass'))throw Error();
    const rows=[];
    for(const [key,{file,line,label,status:baseline}] of left){
      const variant=right.get(key)?.status;
      if(!variant)throw Error();
      rows.push({name:file+':'+line+' · '+label,baseline,variant,changed:baseline!==variant});
    }
    const count=rows.filter(row=>row.changed).length;
    const summary=(hunk?'还原一处改动与当前版本':'UTC 与 Asia/Shanghai')+'对照：'+
      rows.length+' 个用例中，'+count+' 个状态不同。';
    return {summary,different:count>0,rows,lanes:b.lanes};
  }catch{
    signal?.throwIfAborted();
    return {summary:'未取得可比的用例结果，请检查隔离副本所需的依赖和用例范围。',different:null,rows:[],lanes:[]};
  }
}
