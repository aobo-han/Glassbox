import {createServer} from 'node:http';
import {readFile,realpath} from 'node:fs/promises';
import {extname,join} from 'node:path';
import {createEngine} from './engine.mjs';
import {canvasLimit} from './canvas-store.mjs';
import {object,publicError,V2Error} from './errors.mjs';

// Canonicalize only the trusted installation root (including Windows drive
// casing). A link at or below canvas/ or glassbox/ must still fail the check.
const assetRoot=await realpath(new URL('../../',import.meta.url));
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.svg':'image/svg+xml','.json':'application/json','.webp':'image/webp','.png':'image/png',
  '.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.jpg':'image/jpeg'};
const csp="default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'";
const missing=()=>new V2Error(404,'NOT_FOUND','未找到该接口或画布资源。');

function json(res,status,data){
  if(res.destroyed||res.writableEnded)return;
  const body=JSON.stringify(data);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(body);
}
async function staticFile(req,res,url){
  const icon=url.pathname==='/glassbox/mark.svg';
  const file=icon?'mark.svg':url.pathname.slice('/canvas/'.length)||'index.html';
  const type=mime[extname(file)];
  if(!type||!/^(?:[\w-]+\/)*[\w-][\w.-]*$/.test(file))throw missing();
  const path=join(assetRoot,icon?'glassbox':'canvas',file);
  try{
    if(await realpath(path)!==path)throw missing();
    const bytes=await readFile(path);
    res.writeHead(200,{'Content-Type':type+(/^(?:text\/|application\/json)/.test(type)?'; charset=utf-8':'')});
    res.end(req.method==='HEAD'?undefined:bytes);
  }catch{throw missing()}
}
async function body(req,limit){
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))
    throw new V2Error(415,'JSON_REQUIRED','请使用 application/json。');
  const chunks=[];
  let size=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>limit){
      req.resume();
      throw new V2Error(413,'BODY_TOO_LARGE','请求体超过大小限制。');
    }
    chunks.push(chunk);
  }
  try{
    const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(object(value))return value;
  }catch{}
  throw new V2Error(400,'INVALID_JSON','请提供有效的 JSON 对象。');
}
function segment(id){
  try{return decodeURIComponent(id)}
  catch{throw new V2Error(400,'INVALID_ID','无效的标识符。')}
}

export function createDaemon(root){
  const clients=new Set(),shutdown=new AbortController();
  const engine=createEngine(root,(event,data)=>{
    if(!clients.size)return;
    const frame='event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n';
    for(const res of clients){
      if(res.writableLength>4*1024*1024)res.destroy();
      else res.write(frame);
    }
  });
  let heartbeat,server;
  function subscribe(res){
    if(clients.size>=64)throw new V2Error(429,'EVENTS_BUSY','事件流连接已满。');
    engine.watch();
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',Connection:'keep-alive'});
    res.write(': connected\n\n');
    clients.add(res);
    heartbeat??=setInterval(()=>{for(const client of clients)client.write(': ping\n\n')},15000).unref();
    res.once('close',()=>{
      clients.delete(res);
      if(!clients.size){clearInterval(heartbeat);heartbeat=undefined}
    });
  }
  async function dispatch(req,res){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',csp);
    const host='127.0.0.1:'+req.socket.localPort;
    const get=req.method==='GET',origin=req.headers.origin;
    if(req.headers.host!==host||((origin!==undefined||!get&&req.method!=='HEAD')&&origin!=='http://'+host))
      throw new V2Error(403,'FORBIDDEN_ORIGIN','只允许来自本机工作台的请求。');
    if(!/^\/(?!\/)/.test(req.url)||req.url.includes('\\'))throw missing();
    const url=new URL(req.url,'http://'+host);
    const path=url.pathname,q=url.searchParams;
    if((get||req.method==='HEAD')&&(path==='/canvas'||path.startsWith('/canvas/')||path==='/glassbox/mark.svg'))
      return staticFile(req,res,url);
    if(get&&path==='/api/v2/events')return subscribe(res);
    const send=value=>json(res,200,value);
    if(path==='/api/v2/canvas'&&(get||req.method==='PUT')){
      const id=q.get('id')??'default';
      const data=get?null:await body(req,canvasLimit);
      const {snapshot:{version}}=await engine.read();
      return send(get?engine.canvas.read(version,id):engine.canvas.write(data,version,id));
    }
    if(get){
      if(path==='/api/v2/workspace')return send((await engine.read()).snapshot);
      const graph=path.match(/^\/api\/v2\/features\/([^/]+)\/graph$/);
      if(graph)return send((await engine.read()).builder.graph(segment(graph[1])));
      const expand=path.match(/^\/api\/v2\/nodes\/([^/]+)\/expand$/);
      if(expand)return send((await engine.read()).builder.expand(segment(expand[1]),q.get('kind')));
    }
    if(req.method==='DELETE'&&path==='/api/v2/attach')return send(await engine.disconnect());
    if(req.method==='POST'){
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      const signal=AbortSignal.any([controller.signal,shutdown.signal]);
      if(path==='/api/v2/attach')return send(await engine.connect(await body(req,8192)));
      if(path==='/api/v2/attach/capture')return send(await engine.capture(signal));
      if(path==='/api/v2/experiments/run')return send(await engine.experiment(await body(req,16384),signal));
    }
    throw missing();
  }
  function handle(req,res){
    return dispatch(req,res).catch(error=>{
      const {status,code,message}=publicError(error);
      if(!res.headersSent)json(res,status,{error:{code,message}});
      else res.destroy();
    });
  }
  async function listen(port=0){
    if(!Number.isInteger(port)||port!==0&&(port<1024||port>65535))
      throw new V2Error(400,'INVALID_PORT','无效的本机端口。');
    server=createServer(handle);
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve()});
    });
    return 'http://127.0.0.1:'+server.address().port;
  }
  async function close(){
    shutdown.abort();
    clearInterval(heartbeat);
    for(const client of clients)client.end();
    server?.close();
    server?.closeAllConnections();
    await engine.close();
  }
  return {engine,handle,listen,close};
}

export async function daemonCommand(root){
  const daemon=createDaemon(root);
  const url=await daemon.listen(Number(process.env.GLASSBOX_PORT||43195));
  console.log('Glassbox V2  ·  '+url+'/canvas  (Ctrl+C to stop)');
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>daemon.close());
}
