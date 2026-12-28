const fs=require('node:fs'), path=require('node:path'), Module=require('node:module');
const http=require('node:http'), {AsyncLocalStorage}=require('node:async_hooks');
const net=require('node:net');
const {randomBytes}=require('node:crypto');
const {pathToFileURL,fileURLToPath}=require('node:url');
const cfg=JSON.parse(process.env.GLASSBOX_CONFIG), db=cfg.db;
delete process.env.GLASSBOX_CONFIG;
const root=path.resolve(cfg.root), als=new AsyncLocalStorage();
Error.stackTraceLimit=45;
const mesh=cfg.mesh, peers=mesh?.peers||[];
const hex=n=>randomBytes(n).toString('hex');
function peerFor(host,port){
  host=String(host||'localhost').replace(/^\[|\]$/g,'').toLowerCase();
  return peers.find(p=>((p.hosts||[]).some(h=>String(h).toLowerCase()===host) &&
    Number(port)===Number(p.declaredPort||p.port)) ||
    (['localhost','127.0.0.1','::1'].includes(host) && [p.port,p.declaredPort].filter(Boolean).some(n=>Number(n)===Number(port))));
}
// Only the provisioned database may receive outbound TCP connections.
const socketConnect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args) {
  let a=args[0], opt=Array.isArray(a)?a[0]:a;
  // A Compose Redis hostname is mapped only to this graph's private instance.
  if(mesh?.redisPort && typeof opt==='object' && String(opt?.host).toLowerCase()==='redis' && Number(opt.port)===6379) {
    opt={...opt,host:'127.0.0.1',port:mesh.redisPort};
    if(Array.isArray(a)) a[0]=opt;
    else args[0]=opt;
    a=args[0];
  }
  const port=typeof opt==='object'?opt?.port:opt;
  const host=typeof opt==='object'?opt?.host:typeof args[1]==='string'?args[1]:'localhost';
  const database=db.engine!=='none' && Number(port)===Number(db.port) && [db.host,'localhost','127.0.0.1','::1'].includes(host);
  const peer=peers.some(p=>Number(port)===Number(p.port) && ['localhost','127.0.0.1','::1'].includes(host));
  const redis=mesh?.redisPort && Number(port)===Number(mesh.redisPort) && host==='127.0.0.1';
  if(!database && !peer && !redis) {
    const err=new Error('Glassbox blocked outbound connection to '+String(host)+':'+String(port));err.code='EACCES';throw err;
  }
  return socketConnect.apply(this,args);
};
const startup=[];
const listen=http.Server.prototype.listen;
let active, activeLoc;
http.Server.prototype.listen=function(...args) {
  // A literal port is common in Express. Own the first listener even when
  // the app ignores PORT, and don't let auxiliary listeners escape loopback.
  const first=!active;
  const port=first?cfg.port:0;
  if(typeof args[0]==='object'){
    args[0]={port,host:'127.0.0.1',backlog:args[0]?.backlog};
  }else{
    args[0]=port;
    if(typeof args[1]==='string')args[1]='127.0.0.1';
    else args.splice(1,0,'127.0.0.1');
  }
  if(first) {
    active=this;
    activeLoc=location();
    this.once('listening',()=>Promise.all([...startup,bus.ready()]).then(
      ()=>send({type:'ready'}),
      e=>send({type:'startup-error',error:String(e.message||e)})));
  }
  return listen.apply(this,args);
};
const sources=new Map();
for(const f of cfg.files||[]) {
  try {const abs=path.resolve(root,f);sources.set(abs.toLowerCase(),{file:f,text:fs.readFileSync(abs,'utf8')});}catch{}
}
function send(msg){if(process.connected) process.send(msg);}
// A route handler may reply before a side branch finishes (notifications,
// background writes). Hold the IPC barrier until outstanding peer calls
// report their own responses, with a finite deadline for a failed peer.
const peerCalls=new Set();
function step(loc,kind,title,detail,values={},place='服务器') {
  const ctx=als.getStore();
  if(!ctx?.id || !loc || ctx.count++>=120) return;
  if(mesh&&values.下游跨度){
    if(kind==='route')peerCalls.add(values.下游跨度);
    if(kind==='response')peerCalls.delete(values.下游跨度);
  }
  if(mesh) values={...values,'服务':mesh.name,'跨度':ctx.span,'父跨度':ctx.parent||'无','追踪ID':ctx.trace};
  send({type:'step',requestId:ctx.id,step:{...loc,kind,title,detail,values,place}});
}
function location() {
  const stack=new Error().stack||'';
  for(const line of stack.split('\n')) {
    const m=line.match(/(?:\(|\s)(file:\/\/\/[^()]+?|[A-Za-z]:[\\/][^()]+?|\/[^()]+?):(\d+):\d+\)?$/);
    if(m) {
      let file;try{file=m[1].startsWith('file:')?fileURLToPath(m[1]):m[1];}catch{continue;}
      const s=sources.get(path.resolve(file).toLowerCase());if(s)return {file:s.file,line:+m[2]};
    }
  }
  return als.getStore()?.handler;
}
function fnLocation(fn) {
  const str=Function.prototype.toString.call(fn);
  if(str.includes('[native code]')) return null;
  for(const s of sources.values()) {
    const i=s.text.indexOf(str);
    if(i>=0) return {file:s.file,line:s.text.slice(0,i).split('\n').length};
  }
  return null;
}
const originalEmit=http.Server.prototype.emit;
http.Server.prototype.emit=function(event,...args) {
  if(event!=='request') return originalEmit.call(this,event,...args);
  const [req,res]=args, id=req.headers['x-glassbox-request'];
  // Only requests carrying the gateway's private control header are observed.
  if(!id || req.headers['x-glassbox-control']!==db.control){res.writeHead(403);res.end();return true;}
  const incoming=String(req.headers.traceparent||'').match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/);
  delete req.headers['x-glassbox-control'];delete req.headers['x-glassbox-request'];
  const supplied=String(req.headers['x-glassbox-span']||'');
  const context={id,count:0,responseState:{},trace:incoming?.[1]||hex(16),parent:incoming?.[2],span:incoming&&/^[0-9a-f]{16}$/.test(supplied)?supplied:hex(8)};
  delete req.headers['x-glassbox-span'];
  const trial=req.headers['x-glassbox-trial'];
  delete req.headers['x-glassbox-trial'];
  if(mesh&&trial){
    try{context.probe=JSON.parse(Buffer.from(trial,'base64url').toString())}catch{res.writeHead(400);res.end();return true}
  }
  return als.run(context,()=>{
    if(mesh) step(activeLoc,'receive','接收 HTTP 请求','服务接收 HTTP 请求。',{'方法':req.method,'路径':String(req.url).split('?')[0]},'服务器');
    res.once('finish',()=>als.run(context,()=>step(context.responseState.handler||activeLoc,'response','HTTP '+res.statusCode,
      '应用已完成 HTTP 响应。',{'状态':res.statusCode})));
    if(mesh&&context.probe?.target===mesh.name&&['race','ackLoss','retry','independent','transaction'].includes(context.probe.mode)){
      trialLayer(context,activeLoc,req,res,()=>originalEmit.call(this,event,...args));
      return true;
    }
    return originalEmit.call(this,event,...args);
  });
};
// Resolve only explicitly registered peers. Ordinary external requests retain
// their destination and are rejected by the socket guard.
if(mesh) {
  const {urlToHttpOptions}=require('node:url');
  const https=require('node:https');
  function resolvePeer(options,protocol) {
    const host=options.hostname||options.host||'localhost';
    const port=options.port||(protocol==='https:'?443:80);
    return peerFor(host,port);
  }
  function traceHeaders(headers,ctx,span) {
    return {...headers,'x-glassbox-request':ctx.id,'x-glassbox-control':db.control,
      ...(ctx.probe?{'x-glassbox-trial':Buffer.from(JSON.stringify(ctx.probe)).toString('base64url')}:{}),
      traceparent:'00-'+ctx.trace+'-'+ctx.span+'-01','x-glassbox-span':span};
  }
  for(const [transport,protocol] of [[http,'http:'],[https,'https:']]) {
    const original=transport.request;
    transport.request=function(input,options,callback) {
      let opts, cb;
      if(typeof input==='string'||input instanceof URL) {
        opts={...urlToHttpOptions(new URL(input)),...(typeof options==='object'?options:{})};
        cb=typeof options==='function'?options:callback;
      } else {opts={...input};cb=typeof options==='function'?options:callback;}
      const peer=resolvePeer(opts,protocol), ctx=als.getStore();
      if(!peer||!ctx) return original.apply(this,arguments);
      const loc=location(), span=hex(8);
      step(loc,'route','调用 '+peer.name,'向注册的服务发送 HTTP 请求。',{'目标服务':peer.name,'方法':opts.method||'GET','下游跨度':span},'服务器');
      opts={...opts,hostname:'127.0.0.1',host:'127.0.0.1',port:peer.port,
        headers:traceHeaders(opts.headers,ctx,span)};
      const outgoing=original.call(this,opts,cb);
      outgoing.once('response',res=>als.run(ctx,()=>step(loc,'response','收到 '+peer.name+' · HTTP '+res.statusCode,
        '下游服务返回 HTTP 响应。',{'目标服务':peer.name,'状态':res.statusCode,'下游跨度':span},'服务器')));
      return outgoing;
    };
    transport.get=function(...args){const r=transport.request(...args);r.end();return r;};
  }
  if(typeof globalThis.fetch==='function') {
    const fetch=globalThis.fetch;
    globalThis.fetch=async function(input,init) {
      const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
      const peer=peerFor(url.hostname,url.port||(url.protocol==='https:'?443:80)),ctx=als.getStore();
      if(!peer||!ctx) return fetch(input,init);
      const loc=location(),span=hex(8);
      step(loc,'route','调用 '+peer.name,'向注册的服务发送 HTTP 请求。',{'目标服务':peer.name,'方法':init?.method||input?.method||'GET','下游跨度':span},'服务器');
      const headers=new Headers(init?.headers||input?.headers);
      for(const [k,v] of Object.entries(traceHeaders({},ctx,span))) headers.set(k,v);
      url.hostname='127.0.0.1';url.port=String(peer.port);
      const request=typeof Request!=='undefined'&&input instanceof Request?new Request(url,input):url;
      const res=await fetch(request,{...init,headers});
      step(loc,'response','收到 '+peer.name+' · HTTP '+res.status,'下游服务返回 HTTP 响应。',{'目标服务':peer.name,'状态':res.status,'下游跨度':span},'服务器');
      return res;
    };
  }
}
const wrapped=new WeakMap();
function wrap(fn) {
  if(typeof fn!=='function' || fn.handle || fn.stack) return fn;
  if(wrapped.has(fn)) return wrapped.get(fn);
  const loc=fnLocation(fn);
  if(!loc) return fn;
  function enter(self,args) {
    const ctx=als.getStore();
    if(!ctx) return fn.apply(self,args);
    if(ctx.responseState)ctx.responseState.handler=loc;
    if(!ctx.handler) {
      if(mesh) step(loc,'route','接收 HTTP 请求','服务进入应用路由。',{},'服务器');
    }
    return als.run({...ctx,handler:loc},()=>{
      step(loc,'handler','进入 '+(fn.name||'路由处理'), 'Express 调用了此处理函数。',
        {'函数':fn.name||'anonymous','路由处理':true});
      return fn.apply(self,args);
    });
  }
  let out;
  if(fn.length===4) out=function(err,req,res,next){return enter(this,arguments);};
  else out=function(req,res,next){return enter(this,arguments);};
  wrapped.set(fn,out);return out;
}
function instrumentRoute(proto) {
  if(!proto || proto.__glassboxRoutes) return;
  Object.defineProperty(proto,'__glassboxRoutes',{value:true});
  for(const method of ['all','get','post','put','patch','delete','head','options']) {
    const orig=proto[method]; if(typeof orig!=='function') continue;
    proto[method]=function(...args){return orig.apply(this,args.map(a=>Array.isArray(a)?a.map(wrap):wrap(a)));};
  }
}
function sqlStep(q) {
  const ctx=als.getStore(); if(!ctx) return;
  const sql=typeof q==='string'?q:q?.text||q?.sql||q?.query;
  if(typeof sql!=='string') return;
  const op=sql.match(/^\s*(SELECT|INSERT|UPDATE|DELETE|BEGIN|START TRANSACTION|COMMIT|ROLLBACK)\b/i)?.[1]?.toUpperCase();
  if(!op) return;
  if(/^(BEGIN|START TRANSACTION|COMMIT|ROLLBACK)$/.test(op)){
    step(location(),'transactionCommand',op,'数据库驱动收到事务控制命令。',{操作:op},'数据库');
    return;
  }
  const table=sql.match(/\b(?:FROM|INTO|UPDATE)\s+["`]?([A-Za-z_][\w]*)/i)?.[1];
  const values={'操作':op}; if(table) values['表']=table;
  step(ctx.sqlOrigin||location(),op==='SELECT'?'query':'write',db.engine+' · '+op,
    '数据库驱动收到此操作；提交结果由独立连接回读。',values,'数据库');
}
function rawSqlStep(q) {
  // Sequelize already records the application call before invoking its driver.
  if(!/[\\/]node_modules[\\/]sequelize[\\/]/i.test(new Error().stack||'')) sqlStep(q);
}
const req=Module.createRequire(path.join(root,'package.json'));
const compensation=require('./compensate.cjs')({als,step,sources,location,peerFor});
const originalLoad=Module._load;
let sequelizeWrapped;
const mongoWrapped=new WeakSet();
function mongoStep(op,collection){
  const read=['find','findOne','aggregate','countDocuments','estimatedDocumentCount'].includes(op);
  step(location(),read?'query':'write','MongoDB · '+op,'数据库驱动收到此操作。',
    {'操作':op,...(collection?{'集合':collection}:{})},'数据库');
}
function traceMongo(op,collection,call) {
  const ctx=als.getStore();
  if(!ctx || ctx.mongoTracing)return call();
  mongoStep(op,collection);
  return als.run({...ctx,mongoTracing:true},call);
}
Module._load=function(name,parent,isMain) {
  if(name==='dotenv') return {config:()=>({parsed:{}}),parse:()=>({})};
  const mod=originalLoad.apply(this,arguments);
  if(mesh&&name==='axios')compensation.install(mod);
  if(db.engine==='mongodb' && name==='mongoose' && !mongoWrapped.has(mod)) {
    mongoWrapped.add(mod);
    for(const method of ['connect','createConnection']) {
      const orig=mod[method]; if(typeof orig==='function') mod[method]=function(_url,...args){return orig.call(this,db.url,...args);};
    }
    const exec=mod.Query?.prototype?.exec;
    if(exec) mod.Query.prototype.exec=function(...args){return traceMongo(this.op||'find',this.model?.collection?.name,()=>exec.apply(this,args));};
    const aggregate=mod.Aggregate?.prototype?.exec;
    if(aggregate)mod.Aggregate.prototype.exec=function(...args){return traceMongo('aggregate',this._model?.collection?.name,()=>aggregate.apply(this,args));};
    const save=mod.Model?.prototype?.save;
    if(save)mod.Model.prototype.save=function(...args){return traceMongo('save',this.constructor?.collection?.name,()=>save.apply(this,args));};
    const create=mod.Model?.create;
    if(create)mod.Model.create=function(...args){return traceMongo('create',this.collection?.name,()=>create.apply(this,args));};
  }
  if(db.engine==='mongodb' && name==='mongodb' && !mongoWrapped.has(mod)) {
    mongoWrapped.add(mod);
    for(const method of ['find','findOne','aggregate','countDocuments','estimatedDocumentCount','insertOne','insertMany','updateOne','updateMany','replaceOne','deleteOne','deleteMany','findOneAndUpdate','findOneAndDelete','findOneAndReplace']) {
      const orig=mod.Collection?.prototype?.[method];
      if(typeof orig==='function') mod.Collection.prototype[method]=function(...args){return traceMongo(method,this.collectionName,()=>orig.apply(this,args));};
    }
    const Client=mod.MongoClient;
    if(Client) mod.MongoClient=new Proxy(Client,{construct(target,args,newTarget){return Reflect.construct(target,[db.url,...args.slice(1)],newTarget);},
      get(target,key,receiver){if(key==='connect')return (_url,...args)=>target.connect(db.url,...args);return Reflect.get(target,key,receiver);}});
  }
  if(name==='sequelize' && typeof mod==='function') {
    if(sequelizeWrapped) return sequelizeWrapped;
    const proto=mod.prototype, orig=proto.query;
    if(!proto.__glassboxQuery && typeof orig==='function') {
      Object.defineProperty(proto,'__glassboxQuery',{value:true});
      proto.query=function(sql,...rest){sqlStep(sql);return orig.call(this,sql,...rest);};
      const sync=proto.sync;
      proto.sync=function(...args) {
        const result=sync.apply(this,args);
        startup.push(Promise.resolve(result).then(()=>true,e=>{throw e;}));
        // Attach a rejection handler immediately while the application starts.
        startup[startup.length-1].catch(()=>{});
        return result;
      };
    }
    const dialect=db.engine==='postgresql'?'postgres':'mysql';
    sequelizeWrapped=new Proxy(mod,{get(target,key,receiver){
      if(key==='Sequelize' || key==='default') return sequelizeWrapped;
      return Reflect.get(target,key,receiver);
    },construct(target,args,newTarget){
      const config=args.findLast(x=>x&&typeof x==='object')||{};
      const opts={...config,host:db.host,port:db.port,
        dialect,username:db.user,password:db.password,database:db.database,logging:false};
      delete opts.replication;delete opts.dialectOptions;delete opts.dialectModule;
      // Both Sequelize(url, options) and Sequelize(database, user, password, options).
      return Reflect.construct(target,[db.database,db.user,db.password,opts],newTarget);
    }});
    return sequelizeWrapped;
  }
  return mod;
};
try {
  const dotenv=originalLoad.call(Module,req.resolve('dotenv'),module);
  dotenv.config=dotenv.configDotenv=()=>({parsed:{}});
  dotenv.parse=()=>({});
} catch{}
// ESM imports of CommonJS packages bypass Module._load. Load and instrument
// these packages before importing the entry point as well.
if(db.engine==='postgresql'||db.engine==='mysql') {
  let sequelize;try {sequelize=req('sequelize');}catch{}
  if(sequelize?.addHook) sequelize.addHook('beforeInit',(config,options)=>{
    Object.assign(config,{host:db.host,port:db.port,database:db.database,username:db.user,password:db.password});
    Object.assign(options,{host:db.host,port:db.port,dialect:db.engine==='postgresql'?'postgres':'mysql',
      dialectOptions:{},logging:false,replication:false,dialectModule:undefined,dialectModulePath:undefined});
  });
}
if(db.engine==='mongodb') {
  try {req('mongoose');}catch{}
  try {req('mongodb');}catch{}
}
try {
  const express=req('express');const route=express.Router().route('/');instrumentRoute(Object.getPrototypeOf(route));
  if(mesh) {
    const use=express.application.use;
    express.application.use=function(...args) {
      const registered=location();
      function wrapMiddleware(fn) {
        if(Array.isArray(fn))return fn.map(wrapMiddleware);
        if(typeof fn!=='function'||!registered||(fn.handle&&fn.set))return fn;
        const loc=fnLocation(fn)||registered;
        function invoke(self,args) {
          const ctx=als.getStore();if(!ctx)return fn.apply(self,args);
          if(ctx.responseState)ctx.responseState.handler=loc;
          return als.run({...ctx,handler:loc},()=>fn.apply(self,args));
        }
        return fn.length===4?function(err,req,res,next){return invoke(this,arguments);}:
          function(req,res,next){return invoke(this,arguments);};
      }
      return use.apply(this,args.map(wrapMiddleware));
    };
  }
}catch(e){throw e;}
// Raw drivers may be used even when Sequelize is installed in the project.
if(!['none','mongodb'].includes(db.engine)) {
  const local={host:db.host,port:db.port,user:db.user,password:db.password,database:db.database};
  if(db.engine==='postgresql') {
    const pg=req('pg'), Client=pg.Client, query=Client.prototype.query;
    Client.prototype.query=function(sql,...args){rawSqlStep(sql);return query.call(this,sql,...args);};
    const connect=Client.prototype.connect;
    Client.prototype.connect=function(...args){
      Object.assign(this.connectionParameters,local,{ssl:false});this.ssl=false;
      return connect.apply(this,args);
    };
    // pg obtains credentials at construction time, so replace Client for pools too.
    class LocalClient extends Client {constructor(){super(local);}}
    pg.Client=LocalClient;
    const Pool=pg.Pool;
    pg.Pool=class extends Pool {constructor(options){super({...options,...local,Client:LocalClient});}};
  } else {
    const traced=new WeakSet();
    function wrapDriver(conn){
      if(!conn||traced.has(conn))return conn;
      traced.add(conn);
      for(const method of ['query','execute']){
        const call=conn[method];
        if(call)conn[method]=function(sql,...rest){rawSqlStep(sql);return call.call(this,sql,...rest);};
      }
      return conn;
    }
    for(const name of ['mysql','mysql2','mysql2/promise']) {
      let driver;try {driver=req(name);}catch{continue;}
      for(const method of ['createConnection','createPool','createPoolCluster']) {
        if(typeof driver[method]!=='function' || method==='createPoolCluster') continue;
        const orig=driver[method];
        driver[method]=function(options,...args){
          const conn=orig.call(this,{...(typeof options==='object'?options:{}),...local},...args);
          return typeof conn?.then==='function'?conn.then(wrapDriver):wrapDriver(conn);
        };
      }
    }
  }
}
const bus=require('./bus.cjs')({req,mesh,als,step,location,fnLocation,hex});
const atomic=mesh&&['mysql','postgresql'].includes(db.engine)?require('./atomic.cjs')({als,step,location}):null;
if(atomic&&sequelizeWrapped)atomic.install(sequelizeWrapped);
const trialLayer=require('./intent.cjs')({step,atomic,compensation});
process.on('message',async m=>{
  if(m.type!=='flush')return;
  const outstanding=[...peerCalls];
  const deadline=Date.now()+1800;
  while(outstanding.some(id=>peerCalls.has(id))&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,12));
  for(const id of outstanding)peerCalls.delete(id);
  await bus.flush(m.requestId);
  send({type:'flush',id:m.id});
});
const entry=path.resolve(root,cfg.entry);
import(pathToFileURL(entry).href).catch(e=>{console.error(e);process.exitCode=1;});
