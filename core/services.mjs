// Same worker interface as Flask, but one application process and one dedicated
// SQL database per session. This module is never given a URL by the browser.
import {readFileSync,realpathSync} from 'node:fs';
import {join,relative,sep,isAbsolute} from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {createHash} from 'node:crypto';
import {catalog} from '../integrations/live/catalog.mjs';
import {projectSqlSource,applyProjectSql} from './project-schema.mjs';

const labels={mongodb:'MongoDB',node:'Node.js',spring:'Spring Boot',flask:'Flask',postgresql:'PostgreSQL',mysql:'MySQL',sqlite:'SQLite'};
export const stack=p=>p.runtime==='mesh'?{runtime:'微服务 · '+p.services.length,engine:p.engine.split('+').map(s=>labels[s]).join(' + '),services:p.services.map(s=>s.name)}:({runtime:labels[p.runtime]||'Flask',engine:labels[p.engine]||'SQLite'});
const digest=s=>createHash('sha256').update(s).digest('hex');
function checked(root,file){
  if(!file||isAbsolute(file)||file.split(/[\\/]/).some(k=>k.startsWith('.')||!k))throw Error('源码路径无效。');
  const path=realpathSync(join(root,file));
  if(relative(root,path).split(sep).join('/')!==file)throw Error('源码不在登记目录内。');
  return path;
}
function scrub(raw){
  return raw.replace(/\r\n/g,'\n')
    .replace(/((?:secret|password|private.?key|access.?token|api.?key|authorization)[\w]*['"]?\s*[:=]\s*['"])([^'"\n]+)(['"])/gi,'$1[redacted]$3')
    .replace(/(:\/\/)[^/\s:@]+:[^/\s@]+@/g,'$1[redacted]@')
    .replace(/\b(?:sk-|github_pat_|ghp_)[A-Za-z0-9_-]{16,}/g,'[redacted]');
}
export function sourceInfo(p){
  if(p.runtime==='mesh'){
    const sources={};let entry;
    for(const s of p.services){
      const info=sourceInfo(s);
      if(s.name===p.gateway)entry=s.name+'/'+info.entry;
      for(const [f,src] of Object.entries(info.sources))sources[s.name+'/'+f]=src;
    }
    if(!entry)throw Error('未找到网关入口。');
    return {sources,entry,dependencies:[],routes:[],version:digest(JSON.stringify(sources))};
  }
  const root=realpathSync(p.sourceRoot),sources={},dependencies=[];
  let size=0;
  for(const f of p.files){
    if(!/\.(?:[cm]?[jt]sx?|java|sql)$/i.test(f)&&!/(?:^|\/)(?:openapi|swagger)\.ya?ml$/i.test(f))continue;
    const raw=readFileSync(checked(root,f),'utf8');
    if((size+=raw.length)>1800000||Object.keys(sources).length>=190)throw Error('后端源码超过 190 文件或 180 万字符，请缩小业务范围。');
    // Keep actual schema constraints and line numbers, not examples or headers.
    sources[f]=/\.ya?ml$/i.test(f)?scrub(raw).split('\n').map(s=>
      /^\s*(?:[\w-]+:\s*$|(?:type|format|minimum|maximum|minLength|maxLength|pattern|nullable|required|\$ref):\s+.+$)/.test(s)?s:'').join('\n'):scrub(raw);
  }
  for(const f of p.projectSchemaFiles||[]){
    const key='project/'+f;
    if(Object.hasOwn(sources,key))throw Error('项目 SQL 源码名称冲突。');
    const raw=projectSqlSource(p.projectRoot,f);
    if((size+=raw.length)>1800000||Object.keys(sources).length>=190)throw Error('后端源码超过限制。');
    sources[key]=scrub(raw);
  }
  if(!Object.hasOwn(sources,p.entry))throw Error('缺少服务入口源码。');
  const routes=catalog(sources,root);
  return {sources,entry:p.entry,dependencies,routes,version:digest(JSON.stringify(sources))};
}
export class ServiceWorker {
  constructor(profile){
    this.profile=profile;
    this.control=randomUUID();
    this.cookies=new Map();
    this.inflight=new Map();
    this.queue=Promise.resolve();
    this.ready=this.init().catch(async e=>{await this.dispose();throw e});
  }
  async init(){
    const p=this.profile,info=sourceInfo(p);
    if(p.sourceVersion&&info.version!==p.sourceVersion)throw Error('登记后服务端源码已变化，请用启动器重新选择项目。');
    const sourceLines=Object.fromEntries(Object.entries(info.sources).map(([k,v])=>[k,v.split('\n')]));
    const emit=(s,token)=>{
      const pending=token?this.inflight.get(token):this.inflight.size===1?this.inflight.values().next().value:null;
      if(!pending)return;
      if(!sourceLines[s.file]?.[s.line-1]?.trim()||!Number.isInteger(s.line))return;
      pending.step(s);
    };
    if(p.runtime==='mesh'){
      const {startGraph}=await import('../integrations/live/graph.mjs');
      Object.assign(this,await startGraph(p,this.control,emit,()=>this.closed));
      if(this.closed)throw Error('已取消启动。');
      return info;
    }
    if(!['mysql','postgresql'].includes(p.engine))throw Error('需要选择 MySQL 或 PostgreSQL。');
    const {provision}=await import('../integrations/sql/database.mjs');
    const {launch}=p.runtime==='spring'?await import('../integrations/spring/launch.mjs'):await import('../integrations/node-stack/launch.mjs');
    this.db=await provision(p.engine,p.watch||[]);
    if(this.closed)throw Error('启动已取消。');
    await applyProjectSql(p.projectRoot,p.projectSchemaFiles||[],this.db);
    for(const file of p.schemaFiles||[]){
      if(!file.endsWith('.sql'))throw Error('初始化只接受本地 SQL 文件。');
      const ddl=checked(p.sourceRoot,file);
      if(p.runtime==='node'&&(/(?:^|\/)create\.sql$/i.test(file)||/^\s*(?:USE\s+|CREATE\s+DATABASE\s+)/im.test(readFileSync(ddl,'utf8')))){
        await applyProjectSql(p.sourceRoot,[file],this.db);
      }else await this.db.executeFile(ddl);
    }

    this.service=await launch(p,Object.assign(this.db,{control:this.control}),emit);
    if(!Number.isInteger(this.service.port)||this.closed)throw Error('服务没有正常启动。');
    return info;
  }
  async dispose(){
    this.inflight.clear();
    try{await this.service?.close()}finally{await this.db?.close()}
  }
  close(){
    if(!this.closing){
      this.closed=true;
      for(const p of this.inflight.values())p.controller.abort();
      this.closing=this.ready.then(()=>this.dispose(),()=>{}).catch(()=>{});
    }
    return this.closing;
  }
  call(request,step=()=>{}){
    const job=this.queue.then(()=>this.exchange(request,step));
    this.queue=job.catch(()=>{});
    return job;
  }
  async exchange({method,path,headers,body,portal=0},step,probe){
    await this.ready;
    if(this.closed)throw Error('此会话已结束。');
    const before=await this.db.snapshot();
    if(method==='STATE')return {tables:before};
    const id=randomUUID(),controller=new AbortController();
    const url=new URL('http://127.0.0.1:'+this.service.port);
    const {strip}=this.profile;
    const target=new URL(path,url);
    if(strip&&(target.pathname===strip||target.pathname.startsWith(strip+'/')))target.pathname=target.pathname.slice(strip.length)||'/';
    if(target.origin!==url.origin)throw Error('仅可访问本次服务。');
    const outgoing=new Headers(headers);
    if(probe)outgoing.set('x-glassbox-trial',Buffer.from(JSON.stringify(probe)).toString('base64url'));
    outgoing.set('x-glassbox-control',this.control);outgoing.set('x-glassbox-request',id);
    if(this.profile.runtime==='mesh')outgoing.set('traceparent','00-'+id.replaceAll('-','')+'-'+randomBytes(8).toString('hex')+'-01');
    if(!this.cookies.has(portal))this.cookies.set(portal,new Map());
    const jar=this.cookies.get(portal);
    if(jar.size)outgoing.set('cookie',[...jar].map(([k,v])=>k+'='+v).join('; '));
    this.inflight.set(id,{step,controller});
    try{
      const res=await fetch(target,{method,headers:outgoing,body,redirect:'manual',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});
      const chunks=[];let size=0;
      if(res.body)for await(const buf of res.body){
        if((size+=buf.length)>2000000)throw Error('返回内容过大。');
        chunks.push(buf);
      }
      for(const raw of res.headers.getSetCookie()){
        const kv=raw.split(';')[0],i=kv.indexOf('=');
        if(i>0)jar.set(kv.slice(0,i),kv.slice(i+1));
      }
      await this.service.flush?.(id);
      this.pending=null;
      const tables=await this.db.snapshot();
      return {before,tables,engine:this.profile.engine,status:res.status,headers:{'content-type':res.headers.get('content-type')||'text/plain'},
        body:Buffer.concat(chunks).toString('utf8')};
    }finally{this.inflight.delete(id)}
  }
}
