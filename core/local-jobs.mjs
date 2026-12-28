// Cold boots, replay copies and the local model CLI contend for native
// resources on Windows. Existing applications still serve requests directly.
let tail=Promise.resolve(),pending=0;
export const occupied=()=>pending>0;
export function localJob(fn){
  if(pending>=8)return Promise.reject(Error('本机启动与分析队列已满，请稍后重试。'));
  pending++;
  const job=tail.then(fn).finally(()=>{pending--});
  tail=job.catch(()=>{});
  return job;
}
