import {signature} from './mesh.mjs';
import {evidence,propose,experiment} from './causality.mjs';
import {cycles,runCycle} from './cycles.mjs';
import {resilience,runResilience} from './resilience.mjs';
// Only a local operator can install a connection. No browser-supplied commands,
// filesystem paths, or outbound URL targets are ever executed by this endpoint.
import {readdirSync,readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,join,delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {ServiceWorker,stack} from './services.mjs';
import {snapshotForeignCounts} from '../integrations/sql/relationships.mjs';
import {localJob} from './local-jobs.mjs';
const root=fileURLToPath(new URL('../.workbench/',import.meta.url));
const script=fileURLToPath(new URL('../integrations/live/worker.py',import.meta.url));
const sessions=new Map();
const selectPath=slug=>join(root,'live-'+slug);
const idPattern=/^[a-z][a-z0-9-]{0,49}$/;
const json=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function installed(slug){
  if(!idPattern.test(slug))return false;
  const path=selectPath(slug);
  return (['react','vue'].includes(slug)||existsSync(join(path,'registered.json')))&&
    ['app.json','worker.json'].every(f=>existsSync(join(path,f)));
}
export function connections(){
  if(!existsSync(root))return [];
  const found=new Map();
  for(const entry of readdirSync(root,{withFileTypes:true})){
    if(!entry.isDirectory()||!entry.name.startsWith('live-'))continue;
    const slug=entry.name.slice(5);
    if(!installed(slug))continue;
    try{
      const {name,framework}=json(join(selectPath(slug),'app.json'));
      const profile=json(join(selectPath(slug),'worker.json'));
      const key=profile.runtime?json(join(selectPath(slug),'registered.json')).version:slug;
      if(!found.has(key)||!slug.startsWith('local-'))found.set(key,{slug,name,framework,...stack(profile)});
    }catch{}
  }
  return [...found.values()];
}
function envFor(paths){
  const env={};
  for(const k of ['PATH','PATHEXT','SYSTEMROOT','SYSTEMDRIVE','TEMP','TMP','LOCALAPPDATA','USERPROFILE','APPDATA','WINDIR','COMSPEC','LANG']){
    if(process.env[k])env[k]=process.env[k];
  }
  if(paths?.length)env.PYTHONPATH=paths.join(delimiter);
  return {...env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'};
}
function workerFor(slug){
  const profile=json(join(selectPath(slug),'worker.json'));
  if(['node','spring','mesh'].includes(profile.runtime))return new ServiceWorker(profile);
  return new Worker(slug);
}
class Worker {
  constructor(slug){
    const file=join(selectPath(slug),'worker.json'),profile=json(file);
    this.proc=spawn(profile.pythonExe||'python',['-B','-u',script,file],{
      cwd:root,windowsHide:true,env:envFor(profile.pythonPaths),stdio:['pipe','pipe','pipe']
    });
    this.queue=Promise.resolve();
    this.ready=new Promise((ok,reject)=>{
      this.accept=ok;this.reject=reject;
      this.startTimer=setTimeout(()=>this.break('后端初始化超时。'),40000);
    });
    this.proc.stderr.resume();
    this.proc.stdin.on('error',()=>this.break('后端连接已断开。'));
    this.proc.on('error',()=>this.break('无法启动本机 Python 运行器。'));
    this.proc.on('close',()=>this.break('后端进程已退出，请重新打开项目。'));
    createInterface({input:this.proc.stdout}).on('line',line=>{
      let msg;
      try{msg=JSON.parse(line)}catch{return}
      if(msg.type==='ready'){
        clearTimeout(this.startTimer);this.accept(msg);
      }else if(msg.type==='error'&&!msg.id)this.break('后端初始化失败：'+String(msg.message||'请核对 profile。').slice(0,220));
      else if(this.pending?.id===msg.id){
        const job=this.pending;
        if(msg.type==='step')job.step(msg.step);
        else if(['error','response'].includes(msg.type)){
          clearTimeout(job.timer);this.pending=null;
          if(msg.type==='error')job.fail(Error('后端未能处理请求。'));
          else job.ok(msg);
        }
      }
    });
  }
  break(message){
    if(this.closed)return;
    clearTimeout(this.startTimer);clearTimeout(this.pending?.timer);
    this.reject(Error(message));this.pending?.fail(Error(message));
    this.closed=true;
    this.proc.stdin.end();
    const kill=setTimeout(()=>{if(this.proc.exitCode===null)this.proc.kill()},1800);
    kill.unref();
  }
  close(){this.break('隔离会话已结束。')}
  call(data,step=()=>{}){
    const send=()=>new Promise((ok,fail)=>{
      if(this.closed)return fail(Error('会话已关闭。'));
      const id=randomUUID();
      const timer=setTimeout(()=>this.break('请求超过 30 秒，临时会话已停止。'),30000);
      this.pending={id,ok,fail,step,timer};
      this.proc.stdin.write(JSON.stringify({...data,id})+'\n');
    });
    const result=this.queue.then(send);
    this.queue=result.catch(()=>{});
    return result;
  }
}
function remove(id){
  const session=sessions.get(id);
  if(!session)return;
  sessions.delete(id);
  return Promise.allSettled([session.worker,...session.copies].map(worker=>worker.close()));
}
export async function closeSessions(){
  await Promise.all([...sessions.keys()].map(remove));
}
setInterval(()=>{
  for(const [id,s] of sessions){
    const timeout=s.lease?150000:20*60*1000;
    if(!s.copies.size&&Date.now()-s.last>timeout)remove(id);
  }
},30000).unref();
process.once('exit',()=>{for(const id of sessions.keys())remove(id)});
const serverPath=f=>'server/'+f;
function sourceStep(s,key){
  return {...s,file:serverPath(s.file),values:{...s.values,'请求序号':key}};
}
function validate(data){
  if(!['GET','POST','PATCH','PUT','DELETE','HEAD'].includes(data.method)||
    typeof data.path!=='string'||!/^\/(?!\/)/.test(data.path)||/[\\\r\n#]/.test(data.path)||data.path.length>2400||
    (data.body!=null&&(typeof data.body!=='string'||data.body.length>100000)))throw Error('仅支持当前本地应用的 JSON 请求。');
  const headers=Object.fromEntries(Object.entries(data.headers||{}).filter(([k,v])=>
    /^(content-type|authorization|authentication-token|accept|x-access-token|x-csrf-token)$/i.test(k)&&typeof v==='string'&&!/[\r\n]/.test(v)));
  return {method:data.method,path:data.path,headers,body:data.body??null};
}

const different=(a,b)=>Object.keys({...a,...b}).filter(k=>a[k]!==b[k]);
const mutation=data=>['POST','PUT','PATCH','DELETE'].includes(data.method);
const field=k=>k.includes('[');
const metric=k=>field(k)?k:k+' 表行数';
const count=(s,key)=>s?.[key]??'未观测';
function readback(result,events,key){
  const sql=events.filter(e=>e.place==='数据库');
  if(!sql.length)return [];
  const keys=different(result.before,result.tables);
  const known=Object.keys({...result.before,...result.tables}).filter(k=>!field(k));
  // Windows MySQL folds table names. Never convert a missing observation
  // to zero (e.g. an untracked table, a view, or an unresolved SQL alias).
  const match=sqlName=>!sqlName?undefined:known.includes(sqlName)?sqlName:
    result.engine==='mysql'?known.find(k=>k.toLowerCase()===sqlName.toLowerCase()):undefined;
  const observed=sql.map(e=>match(e.values.表)).filter(Boolean);
  const mesh=sql.some(e=>e.values.服务);
  const foreignBefore=snapshotForeignCounts(result.before),foreignAfter=snapshotForeignCounts(result.tables);
  function relationships(table){
    const before=foreignBefore.get(table)||[],after=foreignAfter.get(table)||[];
    return after.flatMap(f=>{
      const prior=before.find(x=>x.field===f.field&&x.parent===f.parent);
      return prior?[f.field+':'+f.parent+':'+prior.count+':'+f.count]:[];
    }).join(',');
  }
  const shown=mesh?[...new Set([...keys,...observed])].filter(k=>observed.includes(k.split('[')[0])):
    keys.length?keys:[...new Set(observed)];
  return shown.slice(0,12).map(name=>{
    const table=name.split('[')[0];
    const row=sql.find(e=>match(e.values.表)===table&&e.kind==='write')||sql.find(e=>match(e.values.表)===table)||sql[0];
    const foreign=relationships(table);
    return {...row,kind:'snapshot',place:'数据库',title:'独立回读 · '+metric(name),
      detail:'独立只读连接在请求前后取样。位置为请求内关联语句；行数相同不代表字段未变。未观测可能为行不存在、超出范围或取值未开放。',
      values:{...(mesh?Object.fromEntries(Object.entries(row.values).filter(([k])=>['服务','引擎','跨度','父跨度','追踪ID','集合'].includes(k))):{}),表:table,指标:metric(name),之前:count(result.before,name),之后:count(result.tables,name),请求序号:key,...(foreign?{外键关联:foreign}:{})}};
  });
}
function safePath(path){
  return path.split('?')[0].replace(/\/[^/]*@[^/]+/g,'/:email').replace(/[A-Za-z0-9_-]{35,}/g,'…').slice(0,120);
}
async function open(slug){
  if(!installed(slug))throw Error('该工程未在本机注册。');
  if(sessions.size>=12)throw Error('临时项目过多，请关闭一个工作台再试。');
  const app=json(join(selectPath(slug),'app.json'));
  const worker=workerFor(slug),id=randomUUID();
  const session={id,slug,worker,last:Date.now(),journal:[],copies:new Set(),seq:0};
  sessions.set(id,session);
  try{
    const info=await worker.ready;
    const sources=Object.fromEntries(Object.entries(info.sources).map(([k,v])=>[serverPath(k),v]));
    if(Object.keys(sources).some(f=>Object.hasOwn(app.sources,f)))throw Error('前后端源码路径冲突。');
    session.snapshot=JSON.stringify(info.sources);
    const deps=(info.dependencies||[]).map(({from,to,line})=>({from:serverPath(from),to:serverPath(to),line}));
    const runtime=stack(worker.profile||{});
    let schema=info.schema;
    try{schema??=await worker.db?.schema?.()}catch{/* Partial inventory is still useful without database metadata. */}
    const {inferRules}=await import('../integrations/live/rules.mjs');
    const assessment=inferRules({...app.sources,...sources},schema);
    session.guards=assessment.rules.filter(r=>r.kind==='guard');
    session.catalog=assessment.schema;
    session.relations=assessment.rules.filter(r=>r.kind==='foreign');
    if(worker.profile?.runtime==='mesh'&&worker.profile.services.some(s=>{
      const code=s.files.map(f=>info.sources[s.name+'/'+f]||'').join('\n');
      return code.includes('process.env.ADMIN_EMAIL')&&code.includes('process.env.ADMIN_PASSWORD');
    }))runtime.demoHint='临时管理员：admin@example.test　密码：GlassboxTest123!';
    session.engine=runtime.engine;
    session.portals=app.portals?.length||0;
    return {id,app:{...app,...runtime,assessment,format:'glassbox-project@1',runs:[],sources:{...app.sources,...sources},
      dependencies:[...app.dependencies||[],...deps],backend:serverPath(info.entry),profiles:worker.profile?.profiles}};
  }catch(e){remove(id);throw e}
}
async function exchange(session,input,emit){
  const data=validate(input),seq=++session.seq;
  if(input.portal!==undefined){
    if(!Number.isInteger(input.portal)||input.portal<0||input.portal>session.portals)throw Error('未知的前端入口。');
    if(input.portal)data.portal=input.portal;
  }
  const steps=[];
  const step=e=>{if(steps.length<160){steps.push(e);emit('step',e)}};
  emit('request',{seq,method:data.method,path:safePath(data.path)});
  const response=await session.worker.call(data,s=>step(sourceStep(s,seq)));
  for(const s of readback(response,steps,seq))step(s);
  const {status,body,headers,before,tables}=response;
  const changed=different(before,tables);
  const record={data,seq,status,before,tables,steps,tokens:responseTokens(body),...evidence(body)};
  session.journal.push(record);
  if(session.journal.length>180)session.journal.shift();
  const options=mutation(data)&&session.journal[0].seq===1?changed.filter(k=>(!field(k)||(k in before&&k in tables))&&
    (session.worker.profile?.runtime!=='mesh'||steps.some(e=>e.kind==='write'&&e.values.表===k&&Number.isFinite(before[k])&&Number.isFinite(tables[k])))).slice(0,12).map(table=>({
    id:'request-'+seq+'-'+table,label:'省略第 '+seq+' 个请求：'+data.method+' '+safePath(data.path),
    metric:'请求结束后 '+metric(table),before:count(tables,table)
  })):[];
  emit('response',{status,headers,body,seq,options});
}
// Replay only requests actually made by this tab. The journal, including login
// material, stays in process memory. Rebind bearer tokens to each new instance.
function responseTokens(body){
  const found=new Map();
  if(!/token|jwt/i.test(body))return found;
  function walk(node,path){
    if(!node||typeof node!=='object'||path.length>=6||found.size>=24)return;
    for(const [k,v] of Object.entries(node).slice(0,100)){
      if(/^(?:access_?token|auth_?token|token|jwt)$/i.test(k)&&typeof v==='string'&&v.length>0&&v.length<16384){
        found.set(JSON.stringify([...path,k]),v);
      }else if(typeof v==='object')walk(v,[...path,k]);
    }
  }
  try{
    walk(JSON.parse(body),[]);
  }catch{}
  return found;
}
async function verify(s,id){
  const journal=s.journal.slice(),target=journal.find(r=>id.startsWith('request-'+r.seq+'-'));
  if(!target||journal[0].seq!==1||!mutation(target.data))throw Error('当前会话缺少原始请求，无法复验。');
  const table=id.slice(('request-'+target.seq+'-').length);
  if(!different(target.before,target.tables).includes(table))throw Error('无对应的表行数变化。');
  const short=detail=>({faithful:false,before:null,after:null,detail});
  if(s.copies.size)throw Error('另一个隔离对照正在执行。');
  async function copy(omit){
    const w=workerFor(s.slug);s.copies.add(w);
    try{
      if(JSON.stringify((await w.ready).sources)!==s.snapshot)throw Error('后端版本变化，请重新打开项目。');
      const tokens=new Map();
      let result;
      for(const item of journal){
        if(item.seq>target.seq)break;
        if(omit&&item===target){
          const state=await w.call({method:'STATE',path:'/',headers:{},body:null});
          return {tables:state.tables,steps:[]};
        }
        const data=structuredClone(item.data);
        for(const k in data.headers){
          const parts=data.headers[k].match(/^((?:Bearer|Token|JWT)\s+)?(\S+)$/i);
          if(parts&&tokens.has(parts[2]))data.headers[k]=(parts[1]||'')+tokens.get(parts[2]);
        }
        const steps=[];
        result=await w.call(data,t=>steps.push(sourceStep(t,item.seq)));
        if(result.status!==item.status||different(item.before,result.before).length||different(item.tables,result.tables).length)return null;
        if(w.profile?.runtime==='mesh'){
          const expected=signature(item.steps);
          if(!expected||signature(steps)!==expected)return null;
        }
        if(item===target)return {tables:result.tables,steps:steps.concat(readback(result,steps,item.seq))};
        if(item.tokens.size)for(const [path,value] of responseTokens(result.body)){
          if(item.tokens.has(path))tokens.set(item.tokens.get(path),value);
        }
      }
    }finally{await w.close();s.copies.delete(w)}
  }
  // Both graphs use fresh stores and secrets.
  const [base,other]=await Promise.all([copy(false),copy(true)]);
  if(!base||!other||different(target.before,other.tables).length)return short('副本未复现相同的 HTTP 状态、服务调用或数据读写，不能验证。');
  const before=count(base.tables,table),after=count(other.tables,table);
  const anchor=base.steps.find(e=>e.kind==='write'&&e.values.表===table)||base.steps.find(e=>e.place==='数据库')||base.steps[0];
  const steps=anchor?[{...anchor,kind:'skip',title:'省略请求 · 独立回读',detail:'此副本未发送目标请求。位置引用基准副本中的语句，未在此处执行。',values:{指标:metric(table),实测:after}}]:[];
  return {before,after,faithful:true,baseline:base.steps,steps,
    detail:(s.worker.profile?.runtime==='mesh'?'已核对逐跳调用、下游返回状态和数据库操作。':'')+'两份全新数据库重放相同的前序请求，基准逐次核对 HTTP 状态、纳入观测的表行数与字段。改动副本仅省略目标请求；结果来自独立 '+s.engine+' 连接，比较截止于这个请求结束时。',
    rows:[{name:'目标请求',before:'HTTP '+target.status,after:'未发送'},...different(base.tables,other.tables).slice(0,24).map(k=>({name:metric(k),before:count(base.tables,k),after:count(other.tables,k)}))]};
}

export async function liveApi(req,res,send){
  let raw='';
  req.setEncoding('utf8');
  for await(const part of req){raw+=part;if(raw.length>230000)return send(413,{error:'请求体过大。'})}
  const input=JSON.parse(raw);
  if(req.url==='/api/live/open'){
    const opened=await localJob(()=>res.destroyed?null:open(input.slug));
    if(!opened)return;
    if(res.destroyed){remove(opened.id);return}
    return send(200,opened);
  }
  const s=sessions.get(input.id);
  if(!s)return send(410,{error:'临时会话已结束，请从作品切换器重新进入。'});
  s.last=Date.now();
  if(req.url==='/api/live/lease'){s.lease=true;return send(200,{ok:true})}
  if(req.url==='/api/live/close'){remove(input.id);return send(200,{ok:true})}
  if(req.url==='/api/live/causes')return send(200,propose(s).map(c=>c.publicPlan));
  if(req.url==='/api/live/resilience')return send(200,resilience(s).map(c=>c.publicPlan));
  if(req.url==='/api/live/stress'){
    const valid=()=>!res.destroyed&&sessions.has(input.id);
    const result=await localJob(()=>runResilience(s,input.plan,{valid,workerFor,sourceStep,responseTokens}));
    if(valid())return send(200,result);
    return;
  }
  if(req.url==='/api/live/cycles')return send(200,cycles(s).map(c=>c.publicPlan));
  if(req.url==='/api/live/cycle'){
    const valid=()=>!res.destroyed&&sessions.has(input.id);
    const result=await localJob(()=>runCycle(s,input.plan,{valid,workerFor,sourceStep,responseTokens}));
    if(valid())return send(200,result);
    return;
  }
  if(req.url==='/api/live/experiment'){
    const valid=()=>!res.destroyed&&sessions.has(input.id);
    const result=await localJob(()=>experiment(s,input.plan,{valid,workerFor,sourceStep,responseTokens}));
    if(valid())return send(200,result);
    return;
  }
  if(req.url==='/api/live/check'){
    const result=await localJob(()=>{
      if(res.destroyed||!sessions.has(input.id))throw Error('临时会话已结束。');
      return verify(s,String(input.option));
    });
    if(!res.destroyed)return send(200,result);
    return;
  }
  if(req.url!=='/api/live/request')return send(404,{});
  res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});
  const emit=(type,data)=>{if(!res.destroyed)res.write(JSON.stringify({type,data})+'\n')};
  try{await exchange(s,input.request,emit)}
  catch(e){
    if(process.env.GLASSBOX_DIAGNOSTICS==='1')
      console.error('Local exchange failed:',s.seq,e.name,e.code||e.cause?.code||'',e.stack?.split('\n').find(l=>l.trim().startsWith('at '))?.slice(0,160));
    emit('error',e.message)
  }
  finally{res.end()}
}
