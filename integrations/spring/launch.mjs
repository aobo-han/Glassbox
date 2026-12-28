import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import readline from 'node:readline';
import {parseAllDocuments} from 'yaml';

const here=path.dirname(fileURLToPath(import.meta.url));
const workspace=path.resolve(here,'../..','.workbench');
const exists=async p=>{try{await fs.access(p);return true}catch{return false}};
async function walk(root,dir=''){
  let out=[];
  for(const e of await fs.readdir(path.join(root,dir),{withFileTypes:true})){
    const rel=path.posix.join(dir,e.name);
    if(e.isDirectory())out.push(...await walk(root,rel));
    else if(e.isFile())out.push(rel);
  }
  return out;
}
const resource='src/main/resources';
const dbProfiles=new Set(['postgres','postgresql','pgsql','mysql','h2','hsqldb','mariadb','oracle','sqlserver','derby']);
const aliases={postgresql:['postgres','postgresql','pgsql'],mysql:['mysql']};
// Read only local Spring configuration. Profile activated documents are applied
// after choosing the active profiles; unrelated documents cannot select them.
async function properties(root,basename,active=[]){
  const result={};
  const flatten=(obj,prefix='')=>{
    if(!obj||typeof obj!=='object'||Array.isArray(obj))return;
    for(const [k,v] of Object.entries(obj)){
      const key=prefix?prefix+'.'+k:k;
      if(Array.isArray(v))result[key]=v.join(',');
      else if(v&&typeof v==='object')flatten(v,key);
      else if(v!=null)result[key]=String(v);
    }
  };
  for(const ext of ['yaml','yml','properties']){
    const file=path.join(root,resource,basename+'.'+ext);if(!await exists(file))continue;
    const text=await fs.readFile(file,'utf8');
    if(ext==='properties'){
      for(const line of text.split(/\r?\n/)){
        const m=line.match(/^\s*([^#!\s:=]+)\s*[:=]\s*(.*?)\s*$/);if(m)result[m[1]]=m[2];
      }
    }else{
      for(const doc of parseAllDocuments(text)){
        if(doc.errors.length)throw Error('Invalid Spring YAML: '+basename+'.'+ext);
        const obj=doc.toJS()||{};
        const activation=obj.spring?.config?.activate?.['on-profile']||obj.spring?.config?.activate?.on?.profile;
        if(activation&&!String(activation).split(',').some(p=>active.includes(p.trim())))continue;
        flatten(obj);
      }
    }
  }
  return result;
}
export async function discover(root,{engine:requested}={}){
  root=path.resolve(root);
  if(!await exists(path.join(root,'pom.xml'))||!await exists(path.join(root,'src/main/java')))return null;
  const pom=await fs.readFile(path.join(root,'pom.xml'),'utf8');
  if(!/spring-boot-(?:starter|maven-plugin|dependencies)/.test(pom))return null;
  const files=(await walk(root,'src/main/java')).filter(p=>p.endsWith('.java'));
  let entry=null;
  for(const f of files){const s=await fs.readFile(path.join(root,f),'utf8');if(/@SpringBootApplication\b/.test(s)){entry=f;break}}
  if(!entry)return null;
  const dependencies=[...pom.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<dependency\b[^>]*>([\s\S]*?)<\/dependency>/g)]
    .map(m=>m[1]).filter(d=>!/<scope>\s*(?:test|provided|system)\s*<\/scope>/i.test(d));
  const artifact=d=>d.match(/<artifactId>\s*([^<]+?)\s*<\/artifactId>/i)?.[1];
  const engines=[];
  if(dependencies.some(d=>artifact(d)==='postgresql'))engines.push('postgresql');
  if(dependencies.some(d=>['mysql-connector-j','mysql-connector-java'].includes(artifact(d))))engines.push('mysql');
  if(requested&&!engines.includes(requested))throw Error(`Spring JDBC driver not found for ${requested}; available: ${engines.join(', ')||'none'}`);
  const engine=requested||engines[0];if(!engine)return null;
  const base=await properties(root,'application');
  const configured=process.env.SPRING_PROFILES_ACTIVE||base['spring.profiles.active']||'';
  const profiles=String(configured).split(',').map(s=>s.trim()).filter(s=>s&&!dbProfiles.has(s));
  if(profiles.some(p=>!/^[-\w.]+$/.test(p)||p.includes('..')))throw Error('Unsupported Spring profile name');
  let platform;
  for(const alias of aliases[engine]){
    if(await Promise.all(['properties','yaml','yml'].map(ext=>exists(path.join(root,resource,`application-${alias}.${ext}`)))).then(a=>a.some(Boolean))){platform=alias;break}
  }
  if(platform)profiles.push(platform);
  const unique=[...new Set(profiles)];
  const config={...await properties(root,'application',unique)};
  for(const p of unique)Object.assign(config,await properties(root,'application-'+p,unique));
  const schemaFiles=[];
  const local=async rel=>{if(!schemaFiles.includes(rel)&&await exists(path.join(root,rel)))schemaFiles.push(rel)};
  if(config['spring.sql.init.mode']!=='never'){
    const dbDir=await (async()=>{for(const a of aliases[engine])if(await exists(path.join(root,resource,'db',a)))return a;return null})();
  const declaredPlatform=config['spring.sql.init.platform'];
  const sqlPlatform=declaredPlatform&&(!dbProfiles.has(declaredPlatform)||aliases[engine].includes(declaredPlatform))
    ?declaredPlatform:dbDir||engine;
    for(const kind of ['schema','data']){
      const locations=config[`spring.sql.init.${kind}-locations`];
      if(locations){
        for(let loc of locations.split(',').map(s=>s.trim()).filter(Boolean)){
          const optional=loc.startsWith('optional:');
          loc=loc.replace(/^optional:/,'').replace(/^classpath\*?:\/?/,'').replace(/\$\{spring\.sql\.init\.platform\}/g,sqlPlatform);
          if(!/^[\w./-]+$/.test(loc)||loc.split('/').includes('..')||path.posix.isAbsolute(loc))throw Error('Only local classpath SQL initialization is supported');
          if(!optional&&!await exists(path.join(root,resource,loc)))throw Error('Spring SQL initialization file not found: '+loc);
          await local(`${resource}/${loc}`);
        }
      }else if(dbDir&&await exists(path.join(root,resource,'db',dbDir,kind+'.sql')))await local(`${resource}/db/${dbDir}/${kind}.sql`);
      else{
        await local(`${resource}/${kind}.sql`);
        await local(`${resource}/${kind}-${sqlPlatform}.sql`);
      }
    }
  }
  return {runtime:'spring',sourceRoot:root,files,entry,engine,engines,profiles:unique,configuredProfiles:!!configured,schemaFiles};
}
async function tools(){
  const base=path.join(workspace,'spring-tools');
  const jd=path.join(base,'jdk'), md=path.join(base,'maven');
  let javaHome=process.env.JAVA_HOME;
  if(await exists(jd)){const [d]=await fs.readdir(jd);if(d)javaHome=path.join(jd,d)}
  const maven=await exists(md)?path.join(md,(await fs.readdir(md))[0],'bin',process.platform==='win32'?'mvn.cmd':'mvn'):'mvn';
  const java=javaHome?path.join(javaHome,'bin',process.platform==='win32'?'java.exe':'java'):'java';
  return {java,maven,env:{...process.env,...(javaHome?{JAVA_HOME:javaHome,PATH:path.join(javaHome,'bin')+path.delimiter+process.env.PATH}:{})}};
}
function run(cmd,args,opts){return new Promise((resolve,reject)=>{
  const p=spawn(cmd,args,{...opts,windowsHide:true,shell:process.platform==='win32'&&cmd.endsWith('.cmd')});
  let tail='';p.stdout?.on('data',b=>tail=(tail+b).slice(-6000));p.stderr?.on('data',b=>tail=(tail+b).slice(-6000));
  p.on('error',reject);p.on('close',code=>code===0?resolve():reject(Error(`Spring build failed (${code}): ${tail}`)));
})}
async function agent(t){
  const dir=path.join(workspace,'spring-agent-build');
  const src=path.join(here,'agent');
  const hash=crypto.createHash('sha256');
  for(const f of await walk(src)){hash.update(f);hash.update(await fs.readFile(path.join(src,f)))}
  const sig=hash.digest('hex'), stamp=path.join(dir,'.signature'), jar=path.join(dir,'target','spring-agent-1.jar');
  if(await exists(jar)&&await exists(stamp)&&(await fs.readFile(stamp,'utf8'))===sig)return jar;
  await fs.rm(dir,{recursive:true,force:true});await fs.cp(src,dir,{recursive:true});
  await run(t.maven,['-s',path.join(here,'settings.xml'),'-q','-DskipTests','package'],{cwd:dir,env:t.env});
  await fs.writeFile(stamp,sig);return jar;
}
async function build(profile,t){
  const root=profile.sourceRoot;
  const inputs=['pom.xml'];
  for(const d of ['src','.mvn'])if(await exists(path.join(root,d)))inputs.push(...await walk(root,d));
  const hash=crypto.createHash('sha256');
  for(const f of inputs){hash.update(f);hash.update(await fs.readFile(path.join(root,f)))}
  const dir=path.join(workspace,'spring-build-'+hash.digest('hex').slice(0,20));
  const marker=path.join(dir,'.built');
  if(!await exists(marker)){
    await fs.rm(dir,{recursive:true,force:true});await fs.mkdir(dir,{recursive:true});
    for(const f of inputs){const dst=path.join(dir,f);await fs.mkdir(path.dirname(dst),{recursive:true});await fs.copyFile(path.join(root,f),dst)}
    await run(t.maven,['-s',path.join(here,'settings.xml'),'-q','-DskipTests','package'],{cwd:dir,env:t.env});await fs.writeFile(marker,'ok');
  }
  const jars=(await fs.readdir(path.join(dir,'target'))).filter(f=>f.endsWith('.jar')&&!f.startsWith('original-')&&!f.endsWith('-sources.jar')&&!f.endsWith('-javadoc.jar'));
  if(jars.length!==1)throw Error('Expected one executable Spring Boot jar');
  return path.join(dir,'target',jars[0]);
}
// Serialise cold builds and JVM boot, not requests to already running apps.
// Concurrent tabs and two replay copies may share the same Maven cache.
let starting=Promise.resolve();
export function launch(profile,db,emit){
  const next=starting.then(()=>boot(profile,db,emit));
  starting=next.then(()=>{},()=>{});
  return next;
}
async function boot(profile,db,emit){
  if(!['postgresql','mysql'].includes(db.engine)||profile.engine!==db.engine||profile.engines&&!profile.engines.includes(db.engine))
    throw Error('Spring database engine does not match the discovered JDBC driver');
  const t=await tools();const jar=await build(profile,t);const agentJar=await agent(t);
  const classes=new Map();
  for(const file of profile.files){
    if(!file.endsWith('.java'))continue;
    const source=await fs.readFile(path.join(profile.sourceRoot,file),'utf8');
    const pkg=source.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1];
    const cls=path.basename(file,'.java');if(cls==='package-info'||cls==='module-info')continue;
    classes.set((pkg?pkg+'.':'')+cls,{file,source,lines:source.split(/\r?\n/)});
  }
  const list=path.join(workspace,'spring-classes-'+crypto.randomUUID()+'.txt');
  await fs.writeFile(list,[...classes.keys()].join('\n'));
  const control=db.control||crypto.randomUUID();
  const port=await freePort();
  const jdbc=`jdbc:${db.engine}://${db.host}:${db.port}/${db.database}`;
  const env={...t.env,GLASSBOX_CONTROL:control,SPRING_DATASOURCE_URL:jdbc,SPRING_DATASOURCE_USERNAME:db.user,SPRING_DATASOURCE_PASSWORD:db.password,SPRING_DOCKER_COMPOSE_ENABLED:'false',SERVER_ADDRESS:'127.0.0.1',SERVER_PORT:String(port)};
  // Discovery chooses a database profile only when the project supplies one.
  // Other active profiles remain in their original order.
  if(profile.profiles?.length||profile.configuredProfiles||Object.hasOwn(env,'SPRING_PROFILES_ACTIVE'))env.SPRING_PROFILES_ACTIVE=(profile.profiles||[]).join(',');
  if(profile.schemaFiles?.length)env.SPRING_SQL_INIT_MODE='never';
  const proc=spawn(t.java,['-Xms64m','-Xmx512m','-XX:ActiveProcessorCount=4','-XX:TieredStopAtLevel=1',
    `-javaagent:${agentJar}=${list}`,'-jar',jar],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let tail='',ended=false;proc.on('exit',()=>ended=true);let queue=Promise.resolve();
  proc.on('error',()=>{ended=true;});
  const complete=new Set(), waiting=new Map();
  const rl=readline.createInterface({input:proc.stdout});
  function locate(cls,method,line){
    const c=classes.get(cls);if(!c)return null;
    if(Number(line)>0&&Number(line)<=c.lines.length)return {file:c.file,line:Number(line)};
    const escaped=method.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const re=new RegExp('\\b'+escaped+'\\s*\\(');
    const idx=c.lines.findIndex(l=>re.test(l)&&!/^\s*(?:\/\/|\*|@)/.test(l)&&/(?:\{|\b(?:public|private|protected|static)\b)/.test(l));
    return {file:c.file,line:idx<0?1:idx+1};
  }
  rl.on('line',l=>{
    const a=l.split('|');let step,id;
    if(a[0]==='GLASSBOX_END'){complete.add(a[1]);waiting.get(a[1])?.();waiting.delete(a[1]);return}
    if(a[0]==='GLASSBOX_CALL'){
      const [,rid,cls,fn,route]=a;const loc=locate(cls.split('$')[0],fn);if(!loc)return;
      id=rid;step={...loc,kind:'handler',title:`进入 ${fn}`,place:'服务器',detail:'JVM 调用了此方法。',values:{函数:fn,...(route==='true'?{路由处理:true}:{})}};
    }else if(a[0]==='GLASSBOX_SQL'){
      const [,rid,cls,fn,line,op,table]=a;const loc=locate(cls,fn,line);if(!loc)return;
      id=rid;step={...loc,kind:op==='SELECT'?'query':'write',title:`JDBC · ${op}`,place:'数据库',detail:'JDBC 执行了此操作。',values:{操作:op,...(table?{表:table}:{})}};
    }else{tail=(tail+'\n'+l).slice(-4000);return}
    queue=queue.then(()=>emit(step,id)).catch(()=>{});
  });
  proc.stderr.on('data',b=>tail=(tail+b).slice(-4000));
  async function flush(id){
    if(id&&!complete.has(id))await new Promise(resolve=>{const timer=setTimeout(()=>{waiting.delete(id);resolve()},3000);waiting.set(id,()=>{clearTimeout(timer);resolve()})});
    else if(!id)await new Promise(r=>setTimeout(r,50));
    if(id)complete.delete(id);
    await queue;
  }
  async function close(){proc.kill();await fs.rm(list,{force:true});}
  try{
    const deadline=Date.now()+120000;
    while(Date.now()<deadline&&!ended){try{await fetch(`http://127.0.0.1:${port}/`,{signal:AbortSignal.timeout(1000)});return {port,control,flush,close}}catch{}await new Promise(r=>setTimeout(r,300))}
    throw Error('Spring startup failed: '+tail);
  }catch(e){await close();throw e}
}
async function freePort(){
  const {createServer}=await import('node:net');const s=createServer();
  await new Promise((resolve,reject)=>s.once('error',reject).listen(0,'127.0.0.1',resolve));
  const p=s.address().port;await new Promise(r=>s.close(r));return p;
}
