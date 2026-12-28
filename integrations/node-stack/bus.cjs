const Module = require('node:module');

module.exports = ({req, mesh, als, step, location, fnLocation, hex}) => {
  if (!mesh?.redisPort) return {ready:async()=>{}, flush:async()=>{}};
  const pending = new Map(), activity = new Map(), subscriptions = new Set(), subscribers = new Set();
  const touch = id => { if(id) activity.set(id, Date.now()); };
  const track = (id, work) => {
    if(!id) return work;
    touch(id);
    let set=pending.get(id); if(!set) pending.set(id,set=new Set());
    const p=Promise.resolve(work); set.add(p);
    p.then(done,done);
    function done(){set.delete(p);touch(id);if(!set.size)pending.delete(id);}
    return p;
  };
  const normalize = c => /^[a-zA-Z0-9_.:-]{1,80}$/.test(String(c)) ? String(c) : 'Redis channel';
  // This subscriber catches handler errors itself. Observe its error report without
  // copying the error or message contents into the trace.
  const errorLog=console.error;
  console.error=function(...args){
    const ctx=als.getStore();
    if(ctx?.messageId)ctx.messageFailed=true;
    return errorLog.apply(this,args);
  };
  const originalLoad=Module._load, wrappers=new WeakMap();
  function wrap(Redis) {
    if(wrappers.has(Redis)) return wrappers.get(Redis);
    class TracedRedis extends Redis {
      constructor(...args) {
        const options = args.find(x=>x && typeof x==='object' && !(x instanceof URL)) || {};
        // Only the graph's private loopback instance is reachable.
        super({...options, host:'127.0.0.1', port:Number(mesh.redisPort), path:undefined,
          tls:undefined, sentinels:undefined, username:undefined, password:undefined, db:0});
      }
      publish(channel, message, ...rest) {
        const ctx=als.getStore();
        if(!ctx?.id) return super.publish(channel,message,...rest);
        const mid=ctx.messageId||hex(8), loc=location(), span=hex(8), topic=normalize(channel);
        const envelope=JSON.stringify({__glassbox_bus:1, body:Buffer.isBuffer(message)?message.toString('base64'):String(message),
          binary:Buffer.isBuffer(message), id:ctx.id, traceparent:`00-${ctx.trace}-${ctx.span}-01`, span, mid,
          probe:ctx.probe && {mode:ctx.probe.mode,target:ctx.probe.target}});
        step(loc,'publish','发布 '+topic,'消息已提交给本地 Redis。',{'消息ID':mid,'主题':topic});
        return track(ctx.id,super.publish(channel,envelope,...rest));
      }
      subscribe(...args) {
        const result=super.subscribe(...args);
        if(result?.then){subscriptions.add(result);result.then(()=>{subscriptions.delete(result);this._glassboxSubscribed?.resolve();},e=>{subscriptions.delete(result);this._glassboxSubscribed?.reject(e);});}
        return result;
      }
      on(event, listener) {
        if(event!=='message') return super.on(event,listener);
        if(!this._glassboxSubscribed){
          let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});
          promise.catch(()=>{});this._glassboxSubscribed={promise,resolve,reject};subscribers.add(promise);
        }
        const loc=fnLocation(listener);
        return super.on(event,function(channel,raw,...args){
          let env;try{env=JSON.parse(String(raw));}catch{}
          if(!env || env.__glassbox_bus!==1 || typeof env.id!=='string') return listener.call(this,channel,raw,...args);
          const match=String(env.traceparent).match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/);
          if(!match || !/^[0-9a-f]{16}$/.test(env.span) || !/^[0-9a-f]{16}$/.test(env.mid)) return;
          const ctx={id:env.id,count:0,trace:match[1],parent:match[2],span:env.span,messageId:env.mid,probe:env.probe};
          const topic=normalize(channel), body=env.binary?Buffer.from(env.body,'base64'):env.body;
          const values={'消息ID':env.mid,'主题':topic};
          return als.run(ctx,()=>{
            const probe=ctx.probe?.target===mesh.name?ctx.probe.mode:null;
            if(probe==='dropMessage'){
              step(loc,'lost','丢弃消息','故障注入跳过本次消费。',values);return;
            }
            if(probe==='redeliver') {
              step(loc,'redeliver','重新投递','故障对照跳过首次处理并重试。',values);
              const retry={...env,probe:undefined};
              const pub=new Redis({host:'127.0.0.1',port:Number(mesh.redisPort),lazyConnect:true});
              const work=Promise.resolve().then(()=>pub.publish(channel,JSON.stringify(retry))).finally(()=>pub.disconnect());
              track(ctx.id,work).catch(()=>{step(loc,'messageError','重新投递失败','本地 Redis 未接受重试。',values);});
              return;
            }
            const invoke=async()=>{
              step(loc,'consume','消费 '+topic,'订阅者开始处理消息。',values);
              try{ctx.messageFailed=false;const result=await listener.call(this,channel,body,...args);
                if(ctx.messageFailed)step(loc,'messageError','消息处理失败','订阅者报告处理错误。',values);
                else step(loc,'consumed','消息处理完成','订阅回调已返回。',values);return result;
              }catch(err){step(loc,'messageError','消息处理失败','订阅回调抛出错误。',values);throw err;}
            };
            const work=(async()=>{const result=await invoke();if(probe==='duplicateMessage')await invoke();return result;})();
            // EventEmitter does not await listeners; retain the work for the request barrier.
            track(ctx.id,work).catch(()=>{});
            return work;
          });
        });
      }
    }
    let proxy;
    proxy=new Proxy(TracedRedis,{get(target,key,receiver){
      if(key==='default'||key==='Redis')return proxy;
      return Reflect.get(target,key,receiver);
    }});
    wrappers.set(Redis,proxy);return proxy;
  }
  Module._load=function(name,...args){
    const mod=originalLoad.call(this,name,...args);
    return name==='ioredis' && typeof mod==='function' ? wrap(mod) : mod;
  };
  return {
    ready:async()=>{await Promise.all([...subscriptions,...subscribers]);},
    flush:async id=>{
      // Pub/sub delivery crosses processes; allow a short quiet period for callbacks.
      const deadline=Date.now()+2500, start=Date.now();
      while(Date.now()<deadline){
        const last=activity.get(id)||start;
        if(!pending.has(id) && Date.now()-last>=150)break;
        await new Promise(r=>setTimeout(r,25));
      }
      activity.delete(id);
    }
  };
};
