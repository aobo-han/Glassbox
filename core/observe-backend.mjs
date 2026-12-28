import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {delimiter,isAbsolute,join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {startNode} from './observe-node.mjs';
import {startSpring} from './observe-spring.mjs';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';

function python(root,backend){
  const win=process.platform==='win32',name=win?'python.exe':'python3';
  const venv=base=>join(base,'.venv',win?'Scripts':'bin',name);
  const bins=process.env.GLASSBOX_PYTHON?[process.env.GLASSBOX_PYTHON]:
    [venv(backend),venv(root),...process.env.PATH.split(delimiter).filter(isAbsolute).map(dir=>join(dir,name))];
  const found=bins.find(f=>isAbsolute(f)&&existsSync(f));
  if(!found)throw Error('请设置 GLASSBOX_PYTHON 为已安装后端依赖的解释器绝对路径。');
  return found;
}

async function startPython({dir,plan},project,signal,{env,login,password}){
  const code=join(dir,plan.dir),root=process.cwd(),db=join(dir,'session.sqlite3');
  for(const [path,content] of Object.entries(project.sources)){
    if(!path.endsWith('.py')||plan.dir!=='.'&&!path.startsWith(plan.dir+'/'))continue;
    const target=join(dir,path);
    mkdirSync(dirname(target),{recursive:true});
    writeFileSync(target,content);
  }
  const {GLASSBOX_DATABASE:seed}=process.env;
  if(seed){
    try{
      const {DatabaseSync,backup}=await import('node:sqlite');
      const source=new DatabaseSync(resolve(seed),{readOnly:true});
      try{await backup(source,db)}finally{source.close()}
    }catch{throw Error('无法复制 GLASSBOX_DATABASE，请指定可读取的 SQLite 测试库。')}
  }
  return pythonService({db,dir,plan,root,code,signal,env,login,password});
}

export async function startBackend(init,project,signal){
  const config=process.env.GLASSBOX_FLOW_ENV;
  let vars={};
  if(config){
    try{vars=parseEnv(readFileSync(config,'utf8'))}
    catch{throw Error('无法读取 GLASSBOX_FLOW_ENV 指定的测试环境文件。')}
  }
  const login=process.env.GLASSBOX_LOGIN||vars.GLASSBOX_LOGIN;
  const password=process.env.GLASSBOX_PASSWORD||vars.GLASSBOX_PASSWORD;
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(GLASSBOX_|BROWSER_|PLAYWRIGHT_)/i.test(k)));
  for(const [key,value] of Object.entries(vars)){
    if(/^[A-Z][A-Z0-9_]*$/.test(key)&&!/^(?:GLASSBOX_|PATH|PYTHON|NODE_|LD_|DYLD_|HOME|USERPROFILE|TMP|TEMP|SYSTEM|COMSPEC|WINDIR)/.test(key))env[key]=value;
  }
  const boot=init.plan.runtime==='spring'?startSpring:init.plan.runtime==='nest'?startNode:startPython;
  return boot(init,project,signal,{env,login,password});
}

async function pythonService({db,dir,plan,root,code,signal,env,login,password}){
  env.DATABASE_URL='sqlite:///'+db.replaceAll('\\','/');
  const proc=spawn(python(root,resolve(plan.dir)),['-I','-B','-u',fileURLToPath(new URL('./observe-asgi.py',import.meta.url)),
    dir,plan.dir,plan.target],{env,cwd:code,signal,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const queue=[];
  let ended=false;
  function stop(){
    ended=true;
    for(const {reject} of queue.splice(0))reject(Error('后端进程退出，请检查 Python 环境和启动配置。'));
  }
  proc.on('error',stop);
  proc.stdin.on('error',stop);
  const done=new Promise(resolve=>proc.once('close',()=>{stop();resolve()}));
  function receive(){
    if(ended)throw Error('后端已停止。');
    return new Promise((resolve,reject)=>queue.push({resolve,reject}));
  }
  const ready=receive();
  createInterface({input:proc.stdout}).on('line',line=>{
    let data;
    try{data=JSON.parse(line)}catch{return stop()}
    const waiter=queue.shift();
    if(!waiter)return;
    if(data.error)waiter.reject(Error('ASGI '+(/^\w+$/.test(data.error)?data.error:'运行失败')+'，请检查后端依赖、临时库和测试环境变量。'));
    else waiter.resolve(data);
  });
  try{
    if(!(await ready).ready)throw Error('后端启动失败。');
  }catch(error){proc.kill();throw error}
  return {
    login,password,
    async send(message){
      const reply=receive();
      proc.stdin.write(JSON.stringify(message)+'\n');
      return reply;
    },
    async close(){
      proc.stdin.end();
      const timer=setTimeout(()=>proc.kill(),1800);
      await done;
      clearTimeout(timer);
    }
  };
}
