import { createServer } from 'node:http';
import {basename} from 'node:path';
import { readFileSync,existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { capture } from './glassbox/capture.js';
import {files as sources,modules as traced} from './core/sample.mjs';
import {handle,archive,receipt} from './core/routes.mjs';
import {studio,loginInfo,loginRun} from './core/studio.mjs';
import {connections,liveApi,closeSessions} from './core/live.mjs';

const port = Number(process.env.GLASSBOX_PORT||43191);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('无效的工作台端口');
const host = '127.0.0.1:'+port;
const base = new URL('./', import.meta.url);
let canvasDaemon;
const read = path => readFileSync(new URL(path,base), 'utf8').replaceAll('\r\n','\n');
registerHooks({
  load(url, ctx, next) {
    return traced.has(url) ? {format:'module',source:traced.get(url),shortCircuit:true} : next(url,ctx);
  }
});
const { login } = await import('./server/login.js');
const { current } = await import('./server/sessions.js');
const { addMember, profile } = await import('./server/members.js');
addMember(17,'linxia','林夏','sail2026');

const files = new Set(['index.html','web/page.js','web/login.js','web/api.js','web/style.css','web/coast.svg',
  'glassbox/explore.js',
  'glassbox/panel.js','glassbox/style.css','glassbox/capture.js','glassbox/icons.js','glassbox/mark.svg','main.js']);
const types={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',json:'application/json'};
const assets=/^(?:studio\/(?:[\w-]+\/)*[\w-]+\.(?:html|js|css|svg)|lab\/(?:adapter\.js|probe\.js|replay\.js|probe-game\.js|recorded-input\.json))$/;
function serve(req,res){
  if(/^\/(?:api\/v2|canvas)(?:\/|\?|$)/.test(req.url)){
    canvasDaemon??=import('./core/v2/daemon.mjs').then(({createDaemon})=>
      createDaemon(process.env.GLASSBOX_FEATURE_ROOT||process.cwd()));
    return canvasDaemon.then(daemon=>daemon.handle(req,res)).catch(()=>{
      res.writeHead(500,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify({error:{code:'V2_UNAVAILABLE',message:'无法打开本机工程目录。'}}));
    });
  }
  const send=(status,data,type='application/json')=>{
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});
    res.end(type==='application/json'?JSON.stringify(data):data);
  };
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'");
  if(req.headers.host!==host || (req.headers.origin&&req.headers.origin!=='http://'+host))return send(403,{});
  if(req.method==='GET'){
    if(req.url==='/api/live/projects')return send(200,connections());
    if(req.url==='/api/status')return send(200,{product:'glassbox-research',studio:true,features:true,
      workspace:process.env.GLASSBOX_FEATURE_ROOT?basename(process.env.GLASSBOX_FEATURE_ROOT):null});
    if(req.url==='/api/studio/features/pool')return import('./core/feature-tests.mjs')
      .then(({poolProject})=>send(200,poolProject()))
      .catch(()=>send(500,{error:'未找到线程池实验源码。'}));
    if(req.url==='/api/studio/self')return import('./core/self.mjs')
      .then(({selfProject})=>send(200,selfProject()))
      .catch(()=>send(500,{error:'本机源码目录读取失败。'}));
    // Serve locally built samples only. Never resolve a client-supplied path.
    const samples=['react','vue','flask'];
    const bundle=slug=>'reports/oss-'+slug+'.glassbox.json';
    if(req.url==='/api/studio/examples')return send(200,samples.filter(slug=>existsSync(new URL(bundle(slug),base))));
    const slug=samples.find(s=>req.url==='/api/studio/example/'+s);
    if(slug){
      try{return send(200,JSON.parse(read(bundle(slug))))}
      catch{return send(404,{error:'本地尚未生成此项目的采集包。'})}
    }
    if(req.url==='/api/studio/login')return send(200,loginInfo());
    if(req.url.startsWith('/api/studio/run/')){
      const record=loginRun(req.url.split('/').at(-1));
      return record?send(200,record):send(404,{error:'记录已过期，请重新操作。'});
    }
    if(req.url.startsWith('/api/record/')){
      const log=archive(req.url.slice('/api/record/'.length));
      if(!log)return send(404,{error:'记录已过期'});
      res.setHeader('Content-Disposition','attachment; filename="glassbox-run.json"');
      return send(200,log)
    }
    if(req.url==='/glassbox/sources')return send(200,sources);
    if(req.url==='/api/me'){
      const id=current(req.headers.cookie);
      return send(200,{user:id?profile(id):null});
    }
    const path=req.url==='/'?'studio/index.html':req.url==='/embedded'?'index.html':req.url.slice(1);
    if(path==='studio/index.html')return import('./core/self.mjs')
      .then(({selfVersion})=>send(200,read(path).replace('</head>','<meta name="glassbox-source" content="'+selfVersion()+'"></head>'),types.html))
      .catch(()=>send(200,read(path),types.html));
    if(!files.has(path)&&!assets.test(path)&&path!=='studio/reading/data/books.json')return send(404,{});
    if(path==='studio/pack/host.html'){
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
      res.setHeader('X-DNS-Prefetch-Control','off');
    }
    if(path==='studio/importer/host.html'){
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
      res.setHeader('X-DNS-Prefetch-Control','off');
    }
    if(req.url==='/embedded'){
      res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'self'; base-uri 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'");
      return send(200,read(path).replace('</head>','<link rel="stylesheet" href="/studio/embed.css"></head>'),types.html);
    }
    if(path.endsWith('.json'))return send(200,JSON.parse(read(path)));
    const url=new URL(path,base).href;
    return send(200,traced.get(url)??read(path),types[path.split('.').pop()]);
  }
  if(req.method!=='POST'||req.headers.origin!=='http://'+host)return send(403,{});
  if(req.url==='/api/logout'){
    current(req.headers.cookie,true);
    res.setHeader('Set-Cookie','manyu_research=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return send(200,{ok:true});
  }
  if(req.headers['content-type']!=='application/json')return send(415,{error:'只接受 JSON'});
  if(req.url==='/api/studio/features/workspace/source'){
    const root=process.env.GLASSBOX_FEATURE_ROOT;
    if(!root)return send(404,{error:'启动时未指定本机工程目录。'});
    return import('./core/workspace.mjs').then(({readWorkspace})=>send(200,readWorkspace(root)))
      .catch(e=>send(400,{error:/^[一-鿿]/.test(e.message)?e.message:'无法读取已选择的工程目录。'}));
  }
  if(req.url==='/api/studio/features/workspace'){
    return import('./core/workspace-tests.mjs').then(m=>m.workspaceTests(req,res,send))
      .catch(e=>{
        if(!res.destroyed&&!res.headersSent)send(400,{error:/^[一-鿿]/.test(e.message)?e.message.slice(0,180):'本机工程测试未完成。'});
      });
  }
  if(req.url==='/api/studio/features/test'||req.url==='/api/studio/features/ask'){
    const run=req.url.endsWith('/test')
      ?import('./core/feature-tests.mjs').then(m=>m.featureTests(req,res,send))
      :import('./core/feature-chat.mjs').then(m=>m.featureChat(req,res,send));
    return run.catch(e=>{
      if(!res.destroyed&&!res.headersSent)send(400,{error:/^[一-鿿]/.test(e.message)?e.message.slice(0,180):'未能完成请求，请重试。'});
    });
  }
  if(req.url==='/api/studio/self/run')return runSelf(req,send).catch(e=>{
    if(!res.destroyed&&!res.headersSent)send(400,{error:/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,120):'未能完成探索，请重新打开项目。'});
  });
  if(req.url.startsWith('/api/live/'))return liveApi(req,res,send).catch(e=>{
    if(!res.destroyed&&!res.headersSent)send(400,{error:/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,180):'无法启动此项目，请检查本机接入配置。'});
  });
  if(['/api/studio/inquire','/api/studio/contrast'].includes(req.url)){
    return studio(req,res,send).catch(e=>{
      if(!res.destroyed&&!res.headersSent)send(400,{error:/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,140):'分析未完成，请保留当前记录并重试。'})
    })
  }
  if(['/api/ask','/api/manual','/api/record','/api/experiment'].includes(req.url)){
    return handle(req,res,send).catch(e=>{
      if(!res.destroyed&&!res.headersSent)send(400,{error:/^[\u4e00-\u9fffA-Z]/.test(e.message)?e.message.slice(0,120):'无法生成可靠结果，保留原记录。'})
    })
  }
  if(req.url!=='/api/login')return send(404,{});
  let text='',tooLong=false;
  req.setEncoding('utf8');
  req.on('data',s=>{if(!tooLong){text+=s;tooLong=text.length>1024}});
  req.on('end',()=>{
    try{
      if(tooLong)return send(413,{});
      const data=JSON.parse(text);
      if(typeof data?.account!=='string'||typeof data?.passcode!=='string')return send(400,{});
      const events=[],trace=capture(events);
      let token;
      function reply(status,body,cookie){
        trace.outgoing={status,body};
        token=cookie;
      }
      login(text,reply,trace);
      receipt(req.headers['x-gb-operation'],events);
      if(token)res.setHeader('Set-Cookie',token);
      res.setHeader('X-Glassbox-Events',Buffer.from(JSON.stringify(events)).toString('base64'));
      send(trace.outgoing.status,trace.outgoing.body);
    }catch{return send(400,{})}
  });
}
async function runSelf(req,send){
  let body='';
  req.setEncoding('utf8');
  for await(const chunk of req){
    body+=chunk;
    if(body.length>1024)return send(413,{error:'探索请求过长。'});
  }
  const input=JSON.parse(body);
  const {exploreSelf}=await import('./core/self.mjs');
  send(200,await exploreSelf(input));
}
const server=createServer((req,res)=>{try{serve(req,res)}catch{res.writeHead(500);res.end()}})
  .listen(port,'127.0.0.1',()=>console.log('Glassbox  ·  http://'+host+'/  (Ctrl+C to stop)'));
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{
  server.close();
  if(canvasDaemon)await canvasDaemon.then(daemon=>daemon.close()).catch(()=>{});
  await closeSessions();
  // Let the last SQL runtime finish its normal shutdown before Node exits.
  server.closeAllConnections();
});
