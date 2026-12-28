import {spawn,execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile,mkdir,truncate} from 'node:fs/promises';
import {request} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import {promisify} from 'node:util';
import {buildSpring} from './observe-spring-build.mjs';
import {startMysql} from './observe-mysql.mjs';
import {mysqlReadback} from './observe-mysql-check.mjs';

const access='--add-exports=java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED';
async function probe(java,dir,signal){
  const source=fileURLToPath(new URL('./GlassboxAgent.java',import.meta.url));
  const classes=join(dir,'probe'),jar=join(dir,'probe.jar');
  const manifest=join(dir,'probe.mf');
  await mkdir(classes);
  await writeFile(manifest,'Premain-Class: GlassboxAgent\n\n');
  const run=(name,args)=>promisify(execFile)(join(dirname(java),name+(process.platform==='win32'?'.exe':'')),
    args,{cwd:dir,signal,windowsHide:true,timeout:45000});
  try{
    await run('javac',[access,'-encoding','UTF-8','-d',classes,source]);
    await run('jar',['--create','--file',jar,'--manifest',manifest,'-C',classes,'.']);
  }catch{throw Error('无法编译 Java 观察器，请使用包含 javac 和 jar 的 JDK 17 或 21。')}
  return jar;
}

// The browser's origin and the local API origin are virtual. Never use
// request headers, URLs or project settings to choose the actual destination.
function relay(port,message,key,id){
  const {method,path,headers,body}=message;
  if(!/^\/(?!\/)/.test(path))throw Error('无效的请求路径。');
  const bytes=Buffer.from(body,'base64');
  return new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,method,path,agent:false,
      headers:{...headers,'content-length':bytes.length,'x-glassbox-control':key,'x-glassbox-request':id,
        connection:'close'}},res=>{
      const chunks=[];
      let size=0;
      res.on('data',part=>{
        size+=part.length;
        if(size>8*1024*1024)res.destroy(Error('响应超过 8 MB。'));
        else chunks.push(part);
      });
      res.on('error',reject);
      res.on('end',()=>{
        const fields=Object.fromEntries(Object.entries(res.headers).map(([k,v])=>
          [k,Array.isArray(v)?v.join(k==='set-cookie'?'\n':', '):v]));
        resolve({status:res.statusCode,headers:fields,body:Buffer.concat(chunks).toString('base64')});
      });
    });
    req.on('error',reject);
    req.setTimeout(25000,()=>req.destroy(Error('Spring 请求超时。')));
    req.end(bytes);
  });
}

async function serve(init,build,db,env,signal){
  const {java,cwd,sourceRoot,classpath}=build;
  const {dir,plan,progress}=init;
  const key=randomUUID(),trace=join(dir,'jdbc.jsonl'),portFile=join(dir,'spring.port');
  const jar=await probe(java,dir,signal);
  const {GLASSBOX_MYSQL_USER:user,GLASSBOX_MYSQL_PASSWORD:password,
    GLASSBOX_MYSQL_PORT:port,GLASSBOX_MYSQL_DATABASE:database}=db.env;
  const url='jdbc:mysql://127.0.0.1:'+port+'/'+database+'?allowPublicKeyRetrieval=true&sslMode=DISABLED&connectionTimeZone=UTC';
  Object.assign(env,{
    GLASSBOX_CONTROL:key,GLASSBOX_SOURCE_ROOT:sourceRoot,GLASSBOX_JAVA_TRACE:trace,
    GLASSBOX_JAVA_PORT_FILE:portFile,GLASSBOX_MYSQL_PORT:port,GLASSBOX_MYSQL_DATABASE:database,
    SPRING_DATASOURCE_URL:url,SPRING_DATASOURCE_USERNAME:user,SPRING_DATASOURCE_PASSWORD:password,
    SPRING_DOCKER_COMPOSE_ENABLED:'false',SERVER_ADDRESS:'127.0.0.1',SERVER_PORT:'0',
    SPRING_JPA_SHOW_SQL:'false',SPRING_DEVTOOLS_RESTART_ENABLED:'false'
  });
  const argsFile=join(dir,'classpath.args');
  if(/["\n\r]/.test(classpath))throw Error('不支持该 Java 类路径。');
  await writeFile(argsFile,'-classpath "'+classpath.replaceAll('\\','/')+'"\n');
  await writeFile(trace,'');
  progress?.('正在启动 Spring Boot 与 JDBC 观察器…');
  const child=spawn(java,['-Xms64m','-Xmx512m','-XX:TieredStopAtLevel=1',access,
    '-javaagent:'+jar,'@'+argsFile,plan.target],{
    env,cwd,signal,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let ended=false,reason='';
  const done=new Promise(resolve=>{
    child.once('close',()=>{ended=true;resolve()});
    child.on('error',()=>{ended=true});
  });
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{
    const name=chunk.toString().match(/\b[A-Za-z]+(?:Exception|Error)\b/g)?.at(-1);
    if(name)reason=name;
  });
  const stop=async()=>{child.kill();await done};
  try{
    for(let i=0;i<600&&!ended;i++){
      signal.throwIfAborted();
      const actual=Number(await readFile(portFile,'utf8').catch(()=>''));
      if(actual>0&&actual<65536)return {actual,key,trace,stop};
      await wait(150,undefined,{signal});
    }
    throw Error('Spring Boot 未能启动'+(reason?'（'+reason+'）':'')+'，请检查测试配置、JDK 和数据库依赖。');
  }catch(error){await stop();throw error}
}

export async function startSpring(init,project,signal,{env,login,password}){
  let db,server,observer;
  const close=async()=>{
    try{await server?.stop()}
    finally{try{await observer?.close()}finally{await db?.close()}}
  };
  try{
    const build=await buildSpring(init,project,signal);
    init.progress?.('正在初始化独立 MySQL 测试库…');
    db=await startMysql(init.dir,signal);
    observer=await mysqlReadback(init.dir,db.env,signal);
    server=await serve(init,build,db,env,signal);
  }catch(error){await close();throw error}
  const {actual,key,trace}=server;
  async function send(message){
    const id=randomUUID(),sites=[];
    await truncate(trace);
    await observer.before();
    let response,changes;
    try{
      response=await relay(actual,message,key,id);
      for(const line of (await readFile(trace,'utf8')).split('\n')){
        if(!line)continue;
        const {id:requestId,...site}=JSON.parse(line);
        if(requestId===id&&Object.hasOwn(project.sources,site.file))sites.push(site);
      }
    }finally{changes=await observer.after(sites)}
    return {...response,sites:[...sites,...changes]};
  }
  // Keep independent snapshots disjoint even if the page fans out.
  let queue=Promise.resolve();
  return {login,password,close,send(message){
    const reply=queue.then(()=>send(message));
    queue=reply.catch(()=>{});
    return reply;
  }};
}
