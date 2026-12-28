import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export async function discover(root,{engine:requested}={}) {
  root = path.resolve(root);
  let pkg;
  try { pkg = JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')); } catch { return null; }
  const deps = {...pkg.dependencies,...pkg.devDependencies};
  if (!deps.express) return null;
  let entry;
  const start=pkg.scripts?.start?.match(/^\s*node\s+([\w./-]+\.[cm]?js)\s*$/)?.[1];
  for(const p of [start,pkg.main,...['index','server','app','src/index','src/server','src/app'].flatMap(n=>['js','cjs','mjs'].map(ext=>n+'.'+ext))].filter(Boolean)) {
    if(p.includes('..')) continue;
    try {if((await fs.stat(path.join(root,p))).isFile()){entry=path.posix.normalize(p);break;}}catch{}
  }
  if (!entry) return null;
  try { await fs.access(path.join(root,entry)); } catch { return null; }
  const files=[], schemaFiles=[];
  async function walk(dir, depth) {
    if(depth>8) return;
    for(const e of await fs.readdir(path.join(root,dir),{withFileTypes:true})) {
      if(e.name.startsWith('.') || ['node_modules','tests','test','coverage','seeders','migrations'].includes(e.name)) continue;
      const rel=path.posix.join(dir,e.name);
      if(e.isDirectory()) await walk(rel,depth+1);
      else if(/\.(?:c?js|mjs)$/.test(e.name) && !/\.(?:test|spec)\./.test(e.name) && files.length<500) files.push(rel);
      else if(/^(?:schema|init|initialize|create)\.sql$/i.test(e.name)) schemaFiles.push(rel);
    }
  }
  await walk('',0);
  if(process.platform==='win32'&&!files.includes(entry))entry=files.find(f=>f.toLowerCase()===entry.toLowerCase())||entry;
  const drivers=[deps.pg&&'postgresql',(deps.mysql||deps.mysql2)&&'mysql',(deps.mongodb||deps.mongoose)&&'mongodb'].filter(Boolean);
  if(requested&&!drivers.includes(requested))throw Error('未安装所选数据库的 Node.js 驱动。');
  return {sourceRoot:root,files,entry,runtime:'node',engine:requested||drivers[0]||'none',schemaFiles};
}

async function freePort() {
  return await new Promise((resolve,reject)=>{
    const s=net.createServer(); s.once('error',reject);
    s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});
  });
}
export async function launch(profile,db,emit) {
  const port=await freePort();
  const secret=randomBytes(32).toString('hex');
  const env={};
  for(const k of ['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC']) if(process.env[k]) env[k]=process.env[k];
  const listenPort=profile.mesh?.port||port;
  Object.assign(env,{PORT:String(listenPort),NODE_ENV:'development',DATABASE_URL:db.url,
    DOTENV_CONFIG_PATH:path.join(here,'__disabled__.env'),DOTENV_CONFIG_QUIET:'true',
    GLASSBOX_CONFIG:JSON.stringify({root:profile.sourceRoot,files:profile.files,entry:profile.entry,db,port:listenPort,mesh:profile.mesh}),
    DEV_DB_USERNAME:db.user,DEV_DB_PASSWORD:db.password,DEV_DB_NAME:db.database,
    DEV_DB_HOSTNAME:db.host,DEV_DB_DIALECT:db.engine,DEV_DB_LOGGING:'',
    DB:db.database,DB_NAME:db.database,DB_DATABASE:db.database,DB_USERNAME:db.user,DB_USER:db.user,DB_PASSWORD:db.password,HOST:db.host,
    DB_HOST:db.host,DB_PORT:String(db.port),PGHOST:db.host,PGPORT:String(db.port),PGUSER:db.user,PGPASSWORD:db.password,PGDATABASE:db.database,
    MYSQL_HOST:db.host,MYSQL_PORT:String(db.port),MYSQL_USER:db.user,MYSQL_PASSWORD:db.password,MYSQL_DATABASE:db.database,
    JWT_SECRET:secret,JWT_KEY:secret,SECRET:secret,
    JWT_SECRET_KEY:secret,RESET_PASSWORD_SECRET_KEY:secret,
    STRIPE_SECRET_KEY:'sk_test_glassbox_local_disabled'},profile.mesh?.env||{});
  const child=fork(path.join(here,'worker.cjs'),[],{cwd:profile.sourceRoot,env,
    execArgv:[],windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  let logs='', pending=new Map(), seq=0, exited=false, ready=false, startupError='';
  child.on('error',()=>{startupError='无法启动 Node 子进程';});
  for(const stream of [child.stdout,child.stderr]) stream.on('data',b=>{logs=(logs+b.toString()).slice(-4000);});
  child.on('message',m=>{
    if(m.type==='ready') ready=true;
    if(m.type==='startup-error') startupError=m.error;
    if(m.type==='step') emit(m.step,m.requestId);
    if(m.type==='flush') { const done=pending.get(m.id); if(done){pending.delete(m.id);done();} }
  });
  child.on('exit',()=>{exited=true;for(const done of pending.values()) done();pending.clear();});
  async function close(){ if(!exited) child.kill(); }
  try {
    const deadline=Date.now()+30000;
    while(Date.now()<deadline) {
      if(exited) throw Error('后端进程退出，请检查项目依赖、入口和数据库初始化设置。');
      if(startupError) throw Error('后端未完成初始化，请检查数据库类型与建表脚本。');
      if(ready) return {port:listenPort,close,flush:async requestId=>{if(exited)return;await new Promise(resolve=>{const id=++seq;pending.set(id,resolve);child.send({type:'flush',id,requestId},err=>{if(err){pending.delete(id);resolve();}});});}};
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error('后端服务启动超时，请检查 Node.js 入口与项目依赖。');
  } catch(e){
    if(process.env.GLASSBOX_DIAGNOSTICS==='1'){
      const hints=logs.match(/(?:Sequelize\w+(?:Error)?|E[A-Z_]{3,32}|ERR_[A-Z_]+|TypeError|SyntaxError|MODULE_NOT_FOUND|ReferenceError|Mongo\w+Error)\b/g)||[];
      console.error('Local worker startup',profile.mesh?.name||profile.runtime,[...new Set(hints)].slice(0,10).join(','));
    }
    await close();throw e;
  }
}
