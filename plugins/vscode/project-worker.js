import {Worker} from 'node:worker_threads';
import {join} from 'node:path';

export function projectWorker(extensionPath,root,buffers){
  const worker=new Worker(join(extensionPath,'out','catalog.mjs'),{workerData:{root,buffers}});
  const requests=new Map();
  let next=0,closed;
  const fail=err=>{
    closed=err;
    for(const {reject} of requests.values())reject(err);
    requests.clear();
  };
  worker.on('error',fail);
  worker.on('exit',()=>fail(new Error('项目已关闭，请刷新目录。')));
  worker.on('message',({seq,value,error,progress})=>{
    const pending=requests.get(seq);
    if(!pending)return;
    if(typeof progress==='string')return pending.onProgress?.(progress);
    requests.delete(seq);
    if(error)pending.reject(Error(error));
    else pending.resolve(value);
  });
  function send(msg,onProgress){
    return new Promise((resolve,reject)=>{
      if(closed)return reject(closed);
      const seq=++next;
      requests.set(seq,{resolve,reject,onProgress});
      worker.postMessage({seq,msg});
    });
  }
  function dispose(){
    if(closed)return;
    fail(new Error('工作区已变化。'));
    // An idle flow still owns a live browser. Wait for the cleanup reply,
    // not a racing response to the step that was interrupted.
    const seq=++next;
    worker.on('message',reply=>{if(reply.seq===seq)worker.terminate()});
    const timeout=setTimeout(()=>worker.terminate(),6000).unref();
    worker.once('exit',()=>clearTimeout(timeout));
    worker.postMessage({seq,msg:{type:'cancel'}});
  }
  return {root,send,dispose};
}
