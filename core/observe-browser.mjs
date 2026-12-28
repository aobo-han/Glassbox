import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {nodeExecutable,terminate} from './workspace-tests.mjs';

// Run bundlers outside the extension and CLI process. Neither the webview nor
// the project gets to supply a command, script path or launch arguments.
export async function observeBrowser(root,version,action,signal,experiment='click',target){
  if(!['click','reload'].includes(experiment))throw Error('未知页面实验。');
  if(experiment==='reload'&&(!['localStorage','sessionStorage'].includes(target?.storage)||
    typeof target.key!=='string'||!target.key))throw Error('刷新对照需要指定一个存储键。');
  const allowed=/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|TZ|PROGRAMFILES(?:\(x86\))?|BROWSER_EXE|PLAYWRIGHT_BROWSERS_PATH)$/i;
  const timeout=AbortSignal.timeout(90000);
  const stop=signal?AbortSignal.any([signal,timeout]):timeout;
  stop.throwIfAborted();
  const worker=fileURLToPath(new URL('./observe-worker.mjs',import.meta.url));
  const child=fork(worker,[],{cwd:root,execPath:nodeExecutable(),execArgv:[],windowsHide:true,
    detached:process.platform!=='win32',stdio:['ignore','ignore','ignore','ipc'],
    env:Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.test(k)))});
  const abort=()=>terminate(child);
  stop.addEventListener('abort',abort,{once:true});
  try{
    return await new Promise((resolve,reject)=>{
      let reply;
      child.on('error',reject);
      child.once('message',message=>{reply=message});
      child.once('close',code=>{
        if(stop.aborted)return reject(Error(timeout.aborted?'观察超过 90 秒，已停止。':'已停止观察。'));
        if(code||!reply?.result)return reject(Error(reply?.error||'浏览器观察意外结束，请检查本机运行环境。'));
        resolve(reply.result);
      });
      const reload=experiment==='reload'?{storage:target.storage,key:target.key}:undefined;
      child.send({version,action,reload});
    });
  }finally{stop.removeEventListener('abort',abort)}
}
