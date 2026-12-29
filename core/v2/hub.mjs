import {lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {object,V2Error} from './errors.mjs';

const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const envMs=(name,fallback)=>{
  const n=Number(process.env[name]);
  return Number.isFinite(n)&&n>0?Math.floor(n):fallback;
};

export function canonicalRoot(input){
  const abs=resolve(input||process.cwd());
  if(abs.startsWith('\\\\'))throw new V2Error(400,'INVALID_ROOT','不支持网络共享路径。');
  let real;
  try{real=realpathSync(abs)}
  catch(err){
    if(err?.code==='ENOENT')throw new V2Error(400,'INVALID_ROOT','指定的本机工程目录不存在。');
    if(err?.code==='EACCES'||err?.code==='EPERM')throw new V2Error(403,'INVALID_ROOT','无权限访问指定的本机工程目录。');
    throw new V2Error(400,'INVALID_ROOT','无法访问指定的本机工程目录。');
  }
  if(!stat(real)?.isDirectory())throw new V2Error(400,'INVALID_ROOT','请选择有效的本机工程目录。');
  return real;
}

function runtimePaths(root){
  const base=canonicalRoot(root);
  const dir=join(base,'.glassbox');
  return {base,dir,file:join(dir,'runtime.json')};
}

function ensureSafeRuntime(base,dir,file,create){
  if(!stat(base)?.isDirectory()||realpathSync(base)!==base)return false;
  if(create&&!stat(dir)){
    try{mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')return false}
  }
  const folder=stat(dir);
  if(!folder||!folder.isDirectory()||realpathSync(dir)!==dir)return false;
  const entry=stat(file);
  if(entry&&(!entry.isFile()||entry.nlink!==1||realpathSync(file)!==file))return false;
  return true;
}

export function writeRuntimeInfo(root,info){
  try{
    const {base,dir,file}=runtimePaths(root);
    if(!ensureSafeRuntime(base,dir,file,true))return false;
    const payload=JSON.stringify({...info,root:base});
    const temp=join(dir,'runtime-'+randomUUID()+'.tmp');
    try{
      writeFileSync(temp,payload,{flag:'wx',mode:0o600,flush:true});
      if(!ensureSafeRuntime(base,dir,file,false))return false;
      renameSync(temp,file);
      return true;
    }finally{
      try{unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}
    }
  }catch{return false}
}

export function readRuntimeInfo(root){
  try{
    const {base,dir,file}=runtimePaths(root);
    if(!ensureSafeRuntime(base,dir,file,false)||!stat(file))return null;
    const data=JSON.parse(readFileSync(file,'utf8'));
    if(!object(data)||typeof data.origin!=='string'||!Number.isInteger(data.port))return null;
    return data;
  }catch{return null}
}

export function removeRuntimeInfo(root,{pid,port}={}){
  try{
    const {base,dir,file}=runtimePaths(root);
    if(!ensureSafeRuntime(base,dir,file,false)||!stat(file))return;
    const current=readRuntimeInfo(base);
    if(!current)return;
    if(pid!==undefined&&current.pid!==pid)return;
    if(port!==undefined&&current.port!==port)return;
    unlinkSync(file);
  }catch{}
}

export async function probeHub(origin,expectedRoot,timeoutMs=envMs('GLASSBOX_PROBE_TIMEOUT_MS',700)){
  if(typeof origin!=='string'||!/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(origin))return null;
  try{
    const res=await fetch(origin+'/api/v2/health',{signal:AbortSignal.timeout(timeoutMs)});
    if(!res.ok)return null;
    const data=await res.json();
    if(!data?.ok||data.product!=='glassbox-v2')return null;
    if(expectedRoot&&realpathSync(data.root)!==canonicalRoot(expectedRoot))return null;
    return {...data,origin};
  }catch{return null}
}

export async function discoverHub(root){
  let base;
  try{base=canonicalRoot(root)}catch{return null}
  const info=readRuntimeInfo(base);
  if(!info)return null;
  const live=await probeHub(info.origin,base);
  if(live)return {...info,...live,origin:info.origin,port:info.port};
  // Clean up dead runtime descriptor when process is gone.
  if(Number.isInteger(info.pid)){
    try{process.kill(info.pid,0)}
    catch(e){if(e.code==='ESRCH')removeRuntimeInfo(base,{pid:info.pid,port:info.port})}
  }
  return null;
}

export function vscodeUriFor(root,file,line=1,column=0){
  const base=canonicalRoot(root);
  const abs=resolve(base,file);
  const rel=relative(base,abs);
  if(rel.startsWith('..')||resolve(base,rel)!==abs)return null;
  const posix=abs.replaceAll('\\','/');
  const prefix=posix.startsWith('/')?'':'/';
  const ln=Number.isInteger(Number(line))&&Number(line)>0?Math.floor(Number(line)):1;
  const col=Number.isInteger(Number(column))&&Number(column)>0?Math.floor(Number(column)):1;
  const encoded=posix.split('/').map(s=>/^[A-Za-z]:$/.test(s)?s:encodeURIComponent(s)).join('/');
  return `vscode://file${prefix}${encoded}:${ln}:${col}`;
}

export function createHubClient(origin,{clientKind='cli',onEvent,onDisconnect}={}){
  const base=origin.replace(/\/$/,'');
  let sseController=null;
  let closed=false;

  async function request(path,{method='GET',body,signal}={}){
    const headers={};
    if(method!=='GET'&&method!=='HEAD'){
      headers.origin=base;
      headers['content-type']='application/json; charset=utf-8';
    }
    const res=await fetch(base+path,{
      method,
      headers,
      body:body===undefined?undefined:JSON.stringify(body),
      signal
    });
    const text=await res.text();
    let parsed;
    try{parsed=text?JSON.parse(text):{}}catch{parsed={}}
    if(!res.ok){
      const msg=parsed?.error?.message||`HTTP ${res.status}`;
      const err=new Error(msg);
      err.status=res.status;
      err.code=parsed?.error?.code;
      throw err;
    }
    return parsed;
  }

  function startEvents(){
    if(closed||sseController)return;
    sseController=new AbortController();
    const url=base+'/api/v2/events?client='+encodeURIComponent(clientKind);
    (async()=>{
      try{
        const res=await fetch(url,{signal:sseController.signal,headers:{accept:'text/event-stream'}});
        if(!res.ok||!res.body)throw new Error('SSE unavailable');
        const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf='';
        while(!closed){
          const {value,done}=await reader.read();
          if(done)break;
          buf+=value.replaceAll('\r\n','\n');
          let idx;
          while((idx=buf.indexOf('\n\n'))>=0){
            const block=buf.slice(0,idx);
            buf=buf.slice(idx+2);
            let eventName='',dataLine='';
            for(const line of block.split('\n')){
              if(line.startsWith('event:'))eventName=line.slice(6).trim();
              else if(line.startsWith('data:'))dataLine+=(dataLine?'\n':'')+line.slice(5).trim();
            }
            if(eventName&&dataLine){
              try{onEvent?.(eventName,JSON.parse(dataLine))}catch{}
            }
          }
        }
      }catch{}
      finally{
        sseController=null;
        if(!closed)onDisconnect?.();
      }
    })();
  }

  return {
    origin:base,
    startEvents,
    health:()=>request('/api/v2/health'),
    workspace:()=>request('/api/v2/workspace'),
    graph:featureId=>request('/api/v2/features/'+encodeURIComponent(featureId)+'/graph'),
    expand:(nodeId,kind)=>request('/api/v2/nodes/'+encodeURIComponent(nodeId)+'/expand?kind='+encodeURIComponent(kind)),
    locate:(file,line=1)=>request('/api/v2/locate?file='+encodeURIComponent(file)+'&line='+encodeURIComponent(String(line))),
    devServers:()=>request('/api/v2/dev-servers'),
    readCanvas:(id='default')=>request('/api/v2/canvas?id='+encodeURIComponent(id)),
    writeCanvas:(data,id='default')=>request('/api/v2/canvas?id='+encodeURIComponent(id),{method:'PUT',body:data}),
    getFocus:()=>request('/api/v2/focus'),
    setFocus:patch=>request('/api/v2/focus',{method:'POST',body:patch}),
    openEditor:location=>request('/api/v2/open-editor',{method:'POST',body:location}),
    connect:body=>request('/api/v2/attach',{method:'POST',body}),
    disconnect:()=>request('/api/v2/attach',{method:'DELETE'}),
    capture:signal=>request('/api/v2/attach/capture',{method:'POST',body:{},signal}),
    experiment:(body,signal)=>request('/api/v2/experiments/run',{method:'POST',body,signal}),
    close(){
      closed=true;
      sseController?.abort();
      sseController=null;
    }
  };
}

export async function ensureDetachedHub(root,{timeoutMs=envMs('GLASSBOX_HUB_START_TIMEOUT_MS',8000)}={}){
  const base=canonicalRoot(root);
  const existing=await discoverHub(base);
  if(existing)return {reused:true,origin:existing.origin,port:existing.port,pid:existing.pid};
  const metaUrl=import.meta?.url;
  const cliPath=metaUrl?fileURLToPath(new URL('../../cli.mjs',metaUrl)):null;
  if(!cliPath)throw new V2Error(500,'HUB_START_UNSUPPORTED','当前环境不支持后台拉起独立 CLI Hub。');
  const child=spawn(process.execPath,[cliPath,'daemon',base,'--no-open'],{
    cwd:base,
    detached:true,
    stdio:'ignore',
    windowsHide:true
  });
  let exited=false;
  child.once('exit',()=>{exited=true});
  child.once('error',()=>{exited=true});
  const deadline=Date.now()+timeoutMs;
  while(Date.now()<deadline){
    const found=await discoverHub(base);
    if(found){
      child.unref();
      return {reused:false,origin:found.origin,port:found.port,pid:found.pid};
    }
    if(exited)break;
    await new Promise(r=>setTimeout(r,150));
  }
  // Never leave an untracked orphan daemon behind when startup times out.
  if(!exited&&child.exitCode===null){
    try{child.kill()}catch{}
  }
  child.unref();
  throw new V2Error(503,'HUB_START_FAILED','未能启动本机 Glassbox Hub，请检查 Node.js 环境后重试（可通过 GLASSBOX_HUB_START_TIMEOUT_MS 调整等待超时）。');
}

export function openUrlInBrowser(url){
  if(typeof url!=='string'||!/^https?:\/\/127\.0\.0\.1:\d{2,5}\//.test(url))return false;
  try{
    if(process.platform==='win32'){
      const child=spawn('explorer.exe',[url],{detached:true,stdio:'ignore',windowsHide:true});
      child.unref();
      return true;
    }
    const cmd=process.platform==='darwin'?'open':'xdg-open';
    const child=spawn(cmd,[url],{detached:true,stdio:'ignore',windowsHide:true});
    child.unref();
    return true;
  }catch{return false}
}

export function openFileInVSCode(root,file,line=1,column=0){
  const base=canonicalRoot(root);
  const abs=resolve(base,file);
  const rel=relative(base,abs);
  if(rel.startsWith('..')||resolve(base,rel)!==abs)return {ok:false,uri:null};
  const ln=Number.isInteger(Number(line))&&Number(line)>0?Math.floor(Number(line)):1;
  const col=Number.isInteger(Number(column))&&Number(column)>0?Math.floor(Number(column)):1;
  const target=`${abs}:${ln}:${col}`;
  const uri=vscodeUriFor(base,rel,ln,col);
  return new Promise(resolveOpen=>{
    const bin=process.platform==='win32'?'code.cmd':'code';
    execFile(bin,['-g',target],{windowsHide:true,timeout:4000},err=>{
      if(!err)return resolveOpen({ok:true,via:'code-cli',uri});
      if(uri&&process.platform==='win32'){
        try{
          const child=spawn('explorer.exe',[uri],{detached:true,stdio:'ignore',windowsHide:true});
          child.unref();
          return resolveOpen({ok:true,via:'vscode-uri',uri});
        }catch{}
      }
      resolveOpen({ok:false,via:'none',uri});
    });
  });
}
