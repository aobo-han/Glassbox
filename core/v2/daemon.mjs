import {createServer} from 'node:http';
import {readFile,realpath} from 'node:fs/promises';
import {basename,extname,join} from 'node:path';
import manifest from '../../package.json' with {type:'json'};
import {createEngine} from './engine.mjs';
import {canvasLimit} from './canvas-store.mjs';
import {detectLocalDevServers} from './dev-servers.mjs';
import {discoverHub,ensureDetachedHub,openUrlInBrowser,removeRuntimeInfo,vscodeUriFor,writeRuntimeInfo} from './hub.mjs';
import {object,publicError,V2Error} from './errors.mjs';

// Canonicalize only the trusted installation root (including Windows drive
// casing). A link at or below canvas/ or glassbox/ must still fail the check.
const assetRoot=await realpath(new URL('../../',import.meta.url)).catch(()=>null);
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.svg':'image/svg+xml','.json':'application/json','.webp':'image/webp','.png':'image/png',
  '.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.jpg':'image/jpeg'};
const csp="default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'";
const bundledCsp="default-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const missing=()=>new V2Error(404,'NOT_FOUND','未找到该接口或画布资源。');

function json(res,status,data){
  if(res.destroyed||res.writableEnded)return;
  const body=JSON.stringify(data);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(body);
}
async function staticFile(req,res,url,bundledCanvasHtml){
  const icon=url.pathname==='/glassbox/mark.svg';
  const file=icon?'mark.svg':url.pathname.slice('/canvas/'.length)||'index.html';
  const type=mime[extname(file)];
  if(!type||!/^(?:[\w-]+\/)*[\w-][\w.-]*$/.test(file))throw missing();
  if(assetRoot){
    const path=join(assetRoot,icon?'glassbox':'canvas',file);
    try{
      if(await realpath(path)===path){
        const bytes=await readFile(path);
        res.writeHead(200,{'Content-Type':type+(/^(?:text\/|application\/json)/.test(type)?'; charset=utf-8':'')});
        res.end(req.method==='HEAD'?undefined:bytes);
        return;
      }
    }catch{}
  }
  if(!icon&&file==='index.html'&&bundledCanvasHtml){
    res.setHeader('Content-Security-Policy',bundledCsp);
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(req.method==='HEAD'?undefined:bundledCanvasHtml);
    return;
  }
  throw missing();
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

export function createDaemon(root,{onEvent,onOpenEditor,hostSurface,bundledCanvasHtml,allowShutdown=false}={}){
  const clients=new Map(),shutdown=new AbortController();
  const broadcast=(event,data)=>{
    onEvent?.(event,data);
    if(!clients.size)return;
    const frame='event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n';
    for(const res of clients.keys()){
      if(res.writableLength>4*1024*1024)res.destroy();
      else res.write(frame);
    }
  };
  const engine=createEngine(root,broadcast);
  let heartbeat,server,boundPort=null,advertised=false;
  const surfaceSummary=()=>{
    const counts={vscode:0,canvas:0,mcp:0,cli:0};
    if(hostSurface&&Object.hasOwn(counts,hostSurface))counts[hostSurface]++;
    for(const kind of clients.values()){
      if(Object.hasOwn(counts,kind))counts[kind]++;
    }
    return counts;
  };
  function subscribe(res,clientKind='canvas'){
    if(clients.size>=64)throw new V2Error(429,'EVENTS_BUSY','事件流连接已满。');
    engine.watch();
    const kind=['vscode','canvas','mcp','cli'].includes(clientKind)?clientKind:'canvas';
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',Connection:'keep-alive'});
    res.write(': connected\n\n');
    clients.set(res,kind);
    broadcast('surfaces.changed',surfaceSummary());
    heartbeat??=setInterval(()=>{
      for(const client of [...clients.keys()]){
        try{
          if(client.destroyed||client.writableEnded)clients.delete(client);
          else client.write(': ping\n\n');
        }catch{
          clients.delete(client);
          client.destroy();
        }
      }
      if(!clients.size){clearInterval(heartbeat);heartbeat=undefined}
    },15000).unref();
    res.once('close',()=>{
      clients.delete(res);
      broadcast('surfaces.changed',surfaceSummary());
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
      return staticFile(req,res,url,bundledCanvasHtml);
    if(get&&path==='/api/v2/events')return subscribe(res,q.get('client')||'canvas');
    const send=value=>json(res,200,value);
    if(get&&path==='/api/v2/health'){
      return send({
        ok:true,
        product:'glassbox-v2',
        root:engine.root,
        rootName:basename(engine.root),
        pid:process.pid,
        version:manifest.version,
        focus:engine.getFocus(),
        surfaces:surfaceSummary()
      });
    }
    if(path==='/api/v2/focus'&&(get||req.method==='POST')){
      if(get)return send({focus:engine.getFocus(),surfaces:surfaceSummary()});
      const patch=await body(req,4096);
      return send({focus:engine.setFocus(patch),surfaces:surfaceSummary()});
    }
    if(get&&path==='/api/v2/dev-servers'){
      const servers=await detectLocalDevServers({excludePorts:[req.socket.localPort]});
      return send({servers});
    }
    if(get&&path==='/api/v2/locate'){
      const file=q.get('file')||'';
      const line=Number(q.get('line')||1);
      return send({match:await engine.locate(file,line)});
    }
    if(path==='/api/v2/canvas'&&(get||req.method==='PUT')){
      const id=q.get('id')??'default';
      const data=get?null:await body(req,canvasLimit);
      const {snapshot:{version}}=await engine.read();
      return send(get?engine.canvas.read(version,id):engine.canvas.write(data,version,id));
    }
    if(get){
      if(path==='/api/v2/workspace'){
        const snap=(await engine.read()).snapshot;
        return send({...snap,focus:engine.getFocus(),surfaces:surfaceSummary()});
      }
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
      if(path==='/api/v2/open-editor'){
        const loc=await body(req,4096);
        if(typeof loc.file!=='string'||!loc.file.trim())
          throw new V2Error(400,'INVALID_LOCATION','请提供有效的源码路径。');
        const vscodeUri=vscodeUriFor(engine.root,loc.file,loc.line,loc.column);
        if(!vscodeUri)throw new V2Error(403,'UNSAFE_LOCATION','目标路径超出当前工程目录。');
        const payload={file:loc.file.replaceAll('\\','/'),line:Number(loc.line)||1,column:Number(loc.column)||0};
        let handled=false;
        if(typeof onOpenEditor==='function'){
          try{handled=Boolean(await onOpenEditor(payload))}catch{}
        }
        if(!handled&&[...clients.values()].includes('vscode')){
          broadcast('editor.open',payload);
          handled=true;
        }
        return send({handled,vscodeUri});
      }
      if(path==='/api/v2/shutdown'){
        if(!allowShutdown)return send({ok:false,managedBy:hostSurface||'host'});
        send({ok:true});
        setImmediate(()=>void close());
        return;
      }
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
  async function bind(port){
    server=createServer(handle);
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve()});
    });
    boundPort=server.address().port;
    return 'http://127.0.0.1:'+boundPort;
  }
  async function listen(port=0,{advertise=false,fallbackRandom=false}={}){
    if(!Number.isInteger(port)||port!==0&&(port<1024||port>65535))
      throw new V2Error(400,'INVALID_PORT','无效的本机端口。');
    let origin;
    try{origin=await bind(port)}
    catch(error){
      if(fallbackRandom&&port!==0&&error?.code==='EADDRINUSE')origin=await bind(0);
      else throw error;
    }
    if(advertise){
      advertised=writeRuntimeInfo(engine.root,{
        pid:process.pid,
        port:boundPort,
        origin,
        startedAt:Date.now(),
        version:manifest.version
      });
    }
    return origin;
  }
  async function close(){
    shutdown.abort();
    clearInterval(heartbeat);
    for(const client of clients.keys())client.end();
    clients.clear();
    server?.close();
    server?.closeAllConnections();
    if(advertised&&boundPort!==null){
      removeRuntimeInfo(engine.root,{pid:process.pid,port:boundPort});
      advertised=false;
    }
    await engine.close();
  }
  return {engine,handle,listen,close,surfaces:surfaceSummary};
}

export async function openCommand(root,{open=true,featureId=null,json=false}={}){
  const hub=await ensureDetachedHub(root);
  const url=new URL('/canvas',hub.origin);
  if(featureId){
    url.searchParams.set('feature',featureId);
    await fetch(hub.origin+'/api/v2/focus',{
      method:'POST',
      headers:{origin:hub.origin,'content-type':'application/json; charset=utf-8'},
      body:JSON.stringify({featureId,source:'cli'})
    }).catch(()=>{});
  }
  if(open)openUrlInBrowser(url.href);
  if(json){
    console.log(JSON.stringify({ok:true,reused:hub.reused,origin:hub.origin,port:hub.port,pid:hub.pid,url:url.href,opened:open}));
    return;
  }
  const tag=hub.reused?'已复用运行中的本机 Hub':'已在后台启动本机 Hub';
  console.log('Glassbox · '+tag+'  →  '+url.href);
  if(!hub.reused)console.log('终端可继续使用；运行 glassbox status 查看联动状态，glassbox stop 停止后台 Hub。');
}

export async function stopCommand(root,{json=false}={}){
  const hub=await discoverHub(root);
  if(!hub){
    if(json)console.log(JSON.stringify({ok:true,stopped:false,running:false}));
    else console.log('Glassbox · 当前工程没有运行中的本机 Hub。');
    return;
  }
  const res=await fetch(hub.origin+'/api/v2/shutdown',{
    method:'POST',
    headers:{origin:hub.origin,'content-type':'application/json; charset=utf-8'},
    body:'{}'
  }).then(r=>r.json()).catch(()=>null);
  if(res?.ok){
    if(json)console.log(JSON.stringify({ok:true,stopped:true,origin:hub.origin,pid:hub.pid}));
    else console.log('Glassbox · 已停止本机 Hub（'+hub.origin+'）。');
    return;
  }
  if(res?.managedBy){
    if(json)console.log(JSON.stringify({ok:false,stopped:false,managedBy:res.managedBy,origin:hub.origin,pid:hub.pid}));
    else console.log('Glassbox · 当前 Hub 由 '+res.managedBy+' 托管，关闭对应窗口时会自动释放。');
    return;
  }
  if(json)console.log(JSON.stringify({ok:false,stopped:false,origin:hub.origin,pid:hub.pid}));
  else console.log('Glassbox · 未能停止 '+hub.origin+'，请检查对应进程（PID '+hub.pid+'）。');
}

export async function daemonCommand(root,{open=false,featureId=null}={}){
  const existing=await discoverHub(root);
  if(existing){
    const url=new URL('/canvas',existing.origin);
    if(featureId)url.searchParams.set('feature',featureId);
    if(featureId){
      await fetch(existing.origin+'/api/v2/focus',{
        method:'POST',
        headers:{origin:existing.origin,'content-type':'application/json; charset=utf-8'},
        body:JSON.stringify({featureId,source:'cli'})
      }).catch(()=>{});
    }
    console.log('Glassbox Hub（已复用运行中的引擎） ·  '+url.href);
    if(open)openUrlInBrowser(url.href);
    return;
  }
  const daemon=createDaemon(root,{allowShutdown:true});
  const preferred=Number(process.env.GLASSBOX_PORT||43195);
  const origin=await daemon.listen(preferred,{advertise:true,fallbackRandom:true});
  const url=new URL('/canvas',origin);
  if(featureId)url.searchParams.set('feature',featureId);
  console.log('Glassbox Hub  ·  '+url.href+'  (Ctrl+C 停止，VS Code / Agent / CLI 自动共享此实例)');
  if(open)openUrlInBrowser(url.href);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>daemon.close());
}
