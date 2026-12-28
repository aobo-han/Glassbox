import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {posix,join} from 'node:path';
import {lstatSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {nodeExecutable,terminate} from './workspace-tests.mjs';

function manifest(root,dir){
  const path=join(root,dir,'package.json');
  try{
    const stat=lstatSync(path);
    if(stat.isFile()&&stat.size<512000)return JSON.parse(readFileSync(path,'utf8'));
  }catch{}
  return {};
}

function nestPlan(root,sources,files){
  const apps=[];
  for(const file of files){
    if(!/(?:^|\/)main\.(?:ts|js|cjs)$/.test(file))continue;
    let dir=posix.dirname(file);
    if(posix.basename(dir)==='src')dir=posix.dirname(dir);
    const pkg=manifest(root,dir),deps={...pkg.devDependencies,...pkg.dependencies};
    if(!deps['@nestjs/core']||!deps.mysql2||pkg.type==='module')continue;
    // Resolve existing, single-file setup entries. No shell, package
    // lifecycle hooks, flags or compound commands in a trusted project.
    const setup=[];
    const names=(process.env.GLASSBOX_SETUP??(process.env.GLASSBOX_DATABASE?'':'db:migrate')).split(',');
    for(const name of names.map(n=>n.trim()).filter(Boolean)){
      const script=pkg.scripts?.[name];
      if(!script&&!process.env.GLASSBOX_SETUP)continue;
      const src=typeof script==='string'&&script.match(/^\s*(?:tsx|ts-node|node)\s+((?:\.\/)?[\w./-]+\.(?:ts|js|cjs))\s*$/)?.[1];
      if(!src||!/^[-:\w]+$/.test(name)||src.startsWith('/')||src.split('/').includes('..')||
        !Object.hasOwn(sources,posix.join(dir,src)))return {error:'初始化脚本必须指向工程内的单个 JS 或 TS 入口。'};
      setup.push({name,file:posix.join(dir,src)});
    }
    apps.push({runtime:'nest',dir,file,setup});
  }
  return apps.length===1?apps[0]:null;
}

function springPlans(root,sources,files){
  const plans=[];
  for(const file of files){
    const match=file.match(/^(?:(.+)\/)?src\/main\/java\/.+\.java$/);
    if(!match||!/@SpringBootApplication\b/.test(sources[file]))continue;
    const dir=match[1]||'.',path=join(root,dir,'pom.xml');
    const stat=lstatSync(path,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.size>512000)continue;
    const pom=readFileSync(path,'utf8').replace(/<!--[\s\S]*?-->/g,'');
    if(!/spring-boot-(?:starter|maven-plugin|dependencies)/.test(pom)||
      !/<artifactId>\s*(?:mysql-connector-j|mysql-connector-java)\s*<\/artifactId>/.test(pom))continue;
    const pkg=sources[file].match(/^\s*package\s+([\w.]+)\s*;/m)?.[1];
    const target=(pkg?pkg+'.':'')+posix.basename(file,'.java');
    plans.push({file,dir,target,runtime:'spring'});
  }
  return plans;
}

export function flowPlan(root,{project}){
  const {sources}=project;
  const files=Object.keys(sources).filter(f=>!/(?:^|\/)(?:__tests__|tests?|fixtures|examples?)\//i.test(f));
  const pages=files.filter(f=>/(?:^|\/)index\.html$/i.test(f)).filter(f=>{
    const pkg=manifest(root,posix.dirname(f));
    return !pkg.dependencies?.['@dcloudio/uni-app']&&!pkg.devDependencies?.['@dcloudio/vite-plugin-uni'];
  });
  const needsBuild=f=>/<script\b[^>]*src\s*=\s*["'][^"']+\.(?:jsx|tsx?|mts)["']/i.test(sources[f]);
  const bundled=pages.filter(needsBuild);
  const entries=process.env.GLASSBOX_WEB_ENTRY?pages.filter(f=>f===process.env.GLASSBOX_WEB_ENTRY):bundled.length?bundled:pages;
  if(entries.length!==1)return null;
  const entry=entries[0],apps=[];
  for(const file of files){
    if(!file.endsWith('.py'))continue;
    const app=sources[file].match(/^(\w+)\s*=\s*(?:\w+\.)?(?:FastAPI|Starlette)\s*\(/m)?.[1];
    if(!app)continue;
    let dir=posix.dirname(file);
    while(dir!=='.'&&Object.hasOwn(sources,dir+'/__init__.py'))dir=posix.dirname(dir);
    const mod=posix.relative(dir,file).slice(0,-3).replaceAll('/','.');
    apps.push({dir,target:mod+':'+app,file});
  }
  const nest=nestPlan(root,sources,files),spring=springPlans(root,sources,files);
  if(spring.length){
    if(spring.length!==1||nest||apps.length)return null;
    return {...spring[0],entry,bundle:needsBuild(entry),description:entry+' → '+spring[0].file+
      ' · Spring Boot + 临时 MySQL。Maven 在副本中编译，首次可能下载依赖。仅在信任此工程和构建插件时运行。'};
  }
  if(nest&&!apps.length){
    const init=nest.setup?.map(item=>item.name).join('、');
    return {...nest,entry,bundle:needsBuild(entry),description:nest.error||entry+' → '+nest.file+
      ' · NestJS + 临时 MySQL'+(process.env.GLASSBOX_DATABASE?'（导入 SQL）':'')+
      (init?'，先运行 '+init:'')+'。会执行项目代码与依赖，仅在信任的工程中使用测试账号。'};
  }
  if(apps.length!==1||nest)return null;
  const {dir,target,file}=apps[0];
  return {entry,dir,target,bundle:!!bundled.length,description:entry+' → '+file+
    ' · 在本机执行项目代码和依赖，使用临时 SQLite'+(process.env.GLASSBOX_DATABASE?' 副本':' 空库')+
    '。仅在信任的工程中运行，请使用测试账号。'};
}

// One private process and one disposable directory per session. The client
// selects a visible control by number; it never supplies a URL or a command.
export function createFlow(root,ex,onProgress){
  const plan=flowPlan(root,ex);
  if(plan?.error)throw Error(plan.error);
  if(!plan)throw Error('需要一个网页入口和一个可识别的后端应用。');
  const version=ex.project.version;
  let child,pending,done,closing=false;
  function start(){
    const execPath=nodeExecutable();
    const dir=mkdtempSync(join(tmpdir(),'glassbox-flow-'));
    const allowed=/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|SYSTEMDRIVE|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|TZ|PROGRAMFILES(?:\(x86\))?|BROWSER_EXE|PLAYWRIGHT_BROWSERS_PATH|JAVA_HOME|MAVEN_HOME|M2_HOME|GLASSBOX_(?:PYTHON|MYSQL_BIN|DATABASE|FLOW_ENV|LOGIN|PASSWORD|SETUP|WEB_ENTRY|JAVA_HOME|MAVEN_HOME|MAVEN_SETTINGS))$/i;
    try{
      child=fork(fileURLToPath(new URL('./observe-journey.mjs',import.meta.url)),[],{
        cwd:root,execPath,execArgv:[],windowsHide:true,detached:process.platform!=='win32',
        stdio:['ignore','ignore','ignore','ipc'],
        env:Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.test(key)))});
    }catch(error){rmSync(dir,{recursive:true,force:true});throw error}
    done=new Promise(resolve=>child.once('close',()=>{
      closing=true;
      pending?.reject(Error('观察已结束。'));
      try{rmSync(dir,{recursive:true,force:true,maxRetries:5})}
      catch{process.emitWarning('未能清理观察临时目录：'+dir)}
      resolve();
    }));
    child.on('error',()=>pending?.reject(Error('无法启动观察进程。')));
    child.on('message',msg=>{
      if(typeof msg.progress==='string'){
        if(pending&&!closing)onProgress?.(msg.progress);
        return;
      }
      if(msg.error)pending?.reject(Error(msg.error));
      else pending?.resolve(msg.view);
    });
    return {dir,plan};
  }
  function close(){
    if(child&&!closing){
      closing=true;
      if(child.connected)child.send({close:true});
      const timer=setTimeout(()=>terminate(child),4000);
      done.then(()=>clearTimeout(timer));
    }
    return done;
  }
  async function step(action){
    if(closing||pending)throw Error('观察已结束或仍在执行。');
    const init=child?undefined:start();
    let timer;
    try{
      return await new Promise((resolve,reject)=>{
        pending={resolve,reject};
        const limit=plan.runtime==='spring'?360000:plan.runtime==='nest'?180000:90000;
        timer=setTimeout(()=>reject(Error('观察超时，请检查后端依赖和数据库配置。')),init?limit:45000);
        child.send({init,action,version});
      });
    }catch(error){close();throw error}
    finally{clearTimeout(timer);pending=null}
  }
  return {step,close};
}
