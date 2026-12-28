import {fork} from 'node:child_process';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startMysql} from './observe-mysql.mjs';

function copySources(dir,plan,project){
  const root=join(dir,'source');
  for(const [file,source] of Object.entries(project.sources)){
    if(plan.dir!=='.'&&!file.startsWith(plan.dir+'/'))continue;
    if(!/\.(?:ts|js|cjs)$/.test(file))continue;
    const path=join(root,file);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,source);
  }
  return root;
}

function runtimePaths(base){
  const dirs=[];
  for(let dir=resolve(base);;dir=dirname(dir)){
    dirs.push(join(dir,'node_modules'));
    if(dir===process.cwd()||dir===dirname(dir))break;
  }
  return dirs;
}

const here=name=>fileURLToPath(new URL(name,import.meta.url));
function codeName(value){return typeof value==='string'&&/^[A-Z][A-Z_0-9]{1,48}$/.test(value)?' ('+value+')':''}

export async function startNode({dir,plan,progress},project,signal,{env,login,password}){
  const paths=runtimePaths(plan.dir);
  for(const name of ['@nestjs/core','mysql2',...(/\.ts$/.test(plan.file)?['typescript']:[])]){
    if(!paths.some(dir=>existsSync(join(dir,name,'package.json'))))throw Error('缺少 '+name+'，请在项目目录安装后端依赖。');
  }
  const root=copySources(dir,plan,project);
  const cwd=join(root,plan.dir);
  const db=await startMysql(dir,signal);
  const {GLASSBOX_MYSQL_USER:user,GLASSBOX_MYSQL_PASSWORD:secret,GLASSBOX_MYSQL_PORT:port,
    GLASSBOX_MYSQL_DATABASE:database}=db.env;

  Object.assign(env,db.env,{
    GLASSBOX_SOURCE_ROOT:root,NODE_PATH:paths.join(delimiter),NODE_ENV:'test',HOST:'127.0.0.1',
    DB_HOST:'127.0.0.1',DB_PORT:port,DB_USER:user,DB_USERNAME:user,DB_PASSWORD:secret,DB_NAME:database,DB_DATABASE:database,
    MYSQL_HOST:'127.0.0.1',MYSQL_PORT:port,MYSQL_USER:user,MYSQL_PASSWORD:secret,MYSQL_DATABASE:database
  });
  let service,seq=0;
  const pending=new Map();
  async function close(){
    if(service){
      service.child.kill();
      await service.done;
    }
    await db.close();
  }
  function run(file,stage){
    signal.throwIfAborted();
    const child=fork(join(root,file),[],{env,cwd,windowsHide:true,signal,
      stdio:['ignore','ignore','pipe','ipc'],
      execArgv:['--enable-source-maps','--no-experimental-strip-types',
        '--require',here('./observe-node-hook.cjs'),'--require',here('./observe-node-compile.cjs')]});
    let exit,code='';
    const done=new Promise(resolve=>{exit=resolve});
    // Don't expose logs, query arguments or connection strings on errors.
    child.stderr.on('data',b=>{
      code ||= b.toString().match(/\b(?:MODULE_NOT_FOUND|EACCES|ERR_[A-Z_]+|ER_[A-Z_]+|[A-Za-z]+Error)\b/)?.[0]||'';
    });
    const ready=new Promise((resolve,reject)=>{
      const fail=()=>{
        reject(Error('后端'+(stage?'初始化 '+stage:'启动')+'失败'+codeName(code)+'，请检查后端依赖、环境和测试库。'));
        for(const reply of pending.values())reply.reject(Error('后端已停止。'));
        pending.clear();
      };
      child.on('error',fail);
      child.once('close',status=>{
        exit();
        if(stage&&status===0)resolve();
        else fail();
      });
      child.on('message',message=>{
        if(message.ready){
          if(stage){child.kill();return}
          return resolve();
        }
        const reply=pending.get(message.id);
        if(!reply)return;
        pending.delete(message.id);
        if(message.error)reply.reject(Error('后端请求未完成'+codeName(message.error)));
        else reply.resolve(message);
      });
    });
    service={child,done};
    return ready;
  }
  try{
    for(const {name,file} of plan.setup){
      progress?.('正在临时库运行 '+name+'…');
      await run(file,name);
    }
    progress?.('正在启动 NestJS 后端…');
    await run(plan.file);
  }catch(error){await close();throw error}
  function send(message){
    return new Promise((resolve,reject)=>{
      const id=++seq;
      if(!service.child.connected)return reject(Error('后端已停止。'));
      pending.set(id,{resolve,reject});
      service.child.send({...message,id});
    });
  }
  return {login,password,send,close};
}
