// Installed only in an isolated replay. A token identifies one user intent,
// not all requests with equal content. It never comes from a browser header.
module.exports=function trialLayer({step,atomic,compensation}){
  const waiting=new Map(),receipts=new Map();
  function rendezvous(key){
    const first=waiting.get(key);
    if(first){clearTimeout(first.timer);waiting.delete(key);first.done(true);return true}
    return new Promise(done=>{
      const timer=setTimeout(()=>{waiting.delete(key);done(false)},6000);
      waiting.set(key,{done,timer});
    });
  }
  function respond(res,status,body,mime='application/json'){
    if(res.headersSent||res.destroyed)return res.destroy();
    res.statusCode=status;
    for(const k of ['content-length','content-encoding','etag','transfer-encoding'])res.removeHeader(k);
    res.setHeader('content-type',mime);
    res.setHeader('content-length',Buffer.byteLength(body));
    res.end(body);
  }
  return async function handle(ctx,loc,req,res,start){
    const p=ctx.probe;
    const fail=()=>respond(res,503,'{"error":"temporary service failure"}');
    try{
      if(p.mode==='transaction'){
        ctx.atomic={};
        const finish=res.end;
        res.end=function(...args){
          res.end=finish;
          const commit=res.statusCode>=200&&res.statusCode<300;
          atomic.end(ctx,commit).then(()=>commit?null:compensation.restore(ctx))
            .then(()=>finish.apply(res,args),()=>fail());
          return res;
        };
        return start();
      }
      if(p.mode==='race'){
        if(!await rendezvous(p.intent)){req.resume();return fail()}
        step(loc,'overlap','请求在写入服务会合','两个不同请求均已到达，尚未进入业务处理。');
      }
      const key=p.intent;
      if(p.repair&&receipts.has(key)){
        req.resume();
        const saved=await receipts.get(key);
        if(!saved)return fail();
        step(loc,'deduplicate','复用同一操作结果','本副本里的同一业务意图只执行一次。');
        return respond(res,saved.status,saved.body,saved.mime);
      }
      let resolve;
      if(p.repair)receipts.set(key,new Promise(done=>{resolve=done}));
      const finish=res.end;
      let ended=false;
      res.once('close',()=>{if(!ended){resolve?.(null);receipts.delete(key)}});
      res.end=function(...args){
        ended=true;res.end=finish;
        const successful=res.statusCode>=200&&res.statusCode<300;
        const body=args[0];
        if(!res.headersSent&&successful&&(typeof body==='string'||Buffer.isBuffer(body))&&Buffer.byteLength(body)<500000){
          resolve?.({status:res.statusCode,body,mime:res.getHeader('content-type')});
          if(p.mode==='ackLoss'){
            step(ctx.responseState.handler||loc,'ackLoss','成功响应被中断','服务处理成功后，故障层向调用方返回 503。',{原状态:res.statusCode});
            fail();return res;
          }
        }else{
          resolve?.(null);receipts.delete(key);
        }
        return finish.apply(this,args);
      };
      start();
    }catch{
      if(!res.writableEnded)fail();
    }
  };
};
