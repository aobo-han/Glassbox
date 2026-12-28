import {spawn} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,isAbsolute,join,posix,resolve} from 'node:path';

const win=process.platform==='win32';
const javaName=win?'java.exe':'java';
function toolHome(names,executable,check){
  const explicit=names.map(name=>process.env[name]).find(Boolean);
  if(explicit)return isAbsolute(explicit)&&check(explicit)?resolve(explicit):null;
  const path=Object.entries(process.env).find(([k])=>k.toLowerCase()==='path')?.[1]||'';
  for(const item of path.split(delimiter)){
    const dir=item.replace(/^"|"$/g,'');
    if(!isAbsolute(dir))continue;
    try{
      const home=dirname(dirname(realpathSync(join(dir,executable))));
      if(check(home))return home;
    }catch{ /* Not a tool installation. */ }
  }
}
function snapshot(cwd,base,sources,signal){
  const root=process.cwd();
  if(base!=='.'&&!base.split('/').every(p=>p&&!p.startsWith('.')&&!/[\\:]/.test(p)))throw Error('无效的 Maven 模块目录。');
  let count=0,remaining=32*1024*1024;
  function copy(rel){
    signal?.throwIfAborted();
    const file=posix.join(base,rel);
    if(++count>12000)throw Error('Spring 资源文件过多，请选择较小的模块。');
    const stat=lstatSync(join(root,file),{throwIfNoEntry:false});
    if(stat?.isDirectory()){
      for(const child of readdirSync(join(root,file))){
        if(!child.startsWith('.')&&child!=='node_modules')copy(rel+'/'+child);
      }
      return;
    }
    if(!stat?.isFile())return;
    if(rel.startsWith('src/main/java/')&&(!rel.endsWith('.java')||!Object.hasOwn(sources,file)))return;
    if(rel.startsWith('src/main/resources/')&&!/\.(?:properties|ya?ml|xml|json|txt|sql|html?|css|[mc]?js|csv|ftl|mustache|graphqls?|factories|imports)$/i.test(rel))return;
    if((remaining-=stat.size)<0)throw Error('Spring 构建输入超过 32 MB。');
    const dst=join(cwd,rel);
    mkdirSync(dirname(dst),{recursive:true});
    writeFileSync(dst,Object.hasOwn(sources,file)?sources[file]:readFileSync(join(root,file)));
  }
  let folder=root;
  for(const segment of [...(base==='.'?[]:base.split('/')),'src','main']){
    folder=join(folder,segment);
    if(!lstatSync(folder,{throwIfNoEntry:false})?.isDirectory())throw Error('Spring 模块目录不存在或是链接。');
  }
  for(const rel of ['pom.xml','src/main/java','src/main/resources'])copy(rel);
  if(!existsSync(join(cwd,'pom.xml')))throw Error('缺少 Maven pom.xml。');
}

// Invoke Maven's ClassWorlds launcher directly. No shell, wrapper scripts,
// .mvn config, user JVM flags, application secrets, or build logs in reports.
export async function buildSpring({dir,plan,progress},project,signal){
  signal?.throwIfAborted();
  const jdk=toolHome(['GLASSBOX_JAVA_HOME','JAVA_HOME'],javaName,base=>
    existsSync(join(base,'bin',javaName))&&existsSync(join(base,'bin',win?'javac.exe':'javac')));
  if(!jdk)throw Error('请设置 GLASSBOX_JAVA_HOME 为项目所需的 JDK 17 或更高版本的安装目录。');
  const mvn=toolHome(['GLASSBOX_MAVEN_HOME','MAVEN_HOME','M2_HOME'],win?'mvn.cmd':'mvn',base=>
    existsSync(join(base,'bin','m2.conf'))&&existsSync(join(base,'boot')));
  if(!mvn)throw Error('请设置 GLASSBOX_MAVEN_HOME 为 Maven 3.9 的安装目录。');
  const sourceRoot=resolve(dir,'source'),cwd=join(sourceRoot,plan.dir);
  snapshot(cwd,plan.dir,project.sources,signal);
  const settings=process.env.GLASSBOX_MAVEN_SETTINGS||join(dir,'central.xml');
  if(!process.env.GLASSBOX_MAVEN_SETTINGS){
    writeFileSync(settings,'<settings><mirrors><mirror><id>central</id><mirrorOf>*</mirrorOf><url>https://repo.maven.apache.org/maven2</url></mirror></mirrors></settings>');
  }
  if(!isAbsolute(settings)||!existsSync(settings))throw Error('GLASSBOX_MAVEN_SETTINGS 必须指向本地 Maven 配置文件。');
  const java=join(jdk,'bin',javaName);
  const args=['-classpath',join(mvn,'boot','*'),'-Dclassworlds.conf='+join(mvn,'bin','m2.conf'),
    '-Dmaven.home='+mvn,'-Dmaven.multiModuleProjectDirectory='+cwd,
    'org.codehaus.plexus.classworlds.launcher.Launcher','-B','-ntp','-s',settings,'-DskipTests','compile',
    'org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath',
    '-DincludeScope=runtime','-Dmdep.outputFile=target/glassbox.classpath'];
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
    /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|TZ)$/i.test(k)));
  progress?.('正在用 Maven 编译 Spring 后端，首次运行可能需要下载依赖…');
  await new Promise((ok,fail)=>{
    const child=spawn(java,args,{cwd,signal,windowsHide:true,env:{...env,JAVA_HOME:jdk},stdio:'ignore'});
    child.on('error',()=>fail(signal?.reason||Error('无法启动 JDK，请检查 GLASSBOX_JAVA_HOME。')));
    child.once('close',status=>status===0?ok():fail(Error('Spring 编译失败，请检查 JDK 版本、Maven 依赖和网络连接。')));
  });
  const output=join(cwd,'target','glassbox.classpath');
  if(!lstatSync(output,{throwIfNoEntry:false})?.isFile())throw Error('Maven 未生成运行时依赖列表。');
  const paths=readFileSync(output,'utf8').trim().split(delimiter);
  if(paths.some(file=>!isAbsolute(file)||!existsSync(file)))throw Error('Maven 运行时依赖不完整。');
  return {java,sourceRoot,cwd,classpath:[join(cwd,'target','classes'),...paths].join(delimiter)};
}
