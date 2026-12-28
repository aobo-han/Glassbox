// Trusted, local Windows "open folder" entry. Never called by the HTTP server.
import {realpathSync, statSync, readFileSync, existsSync, readdirSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync} from 'node:fs';
import {join,resolve,basename,relative,sep,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const json=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
async function open(folder){
  if(!folder||/^(?:\\\\|\/\/)/.test(folder))throw Error('请选择可信的本机项目根目录。');
  const root=realpathSync(folder);
  if(!statSync(root).isDirectory())throw Error('请选择项目目录。');
  const manifest=join(root,'glassbox.live.json');
  const conf=existsSync(manifest)?json(manifest):{};
  const engine=process.argv.slice(3).find(x=>x.startsWith('--engine='))?.slice(9);
  if(engine){
    if(!['postgresql','mysql'].includes(engine))throw Error('数据库可选 postgresql 或 mysql。');
    conf.engine=engine;
  }
  const choose=(base,paths)=>paths.find(f=>existsSync(resolve(base,f)));
  const local=name=>{
    const p=realpathSync(resolve(root,name)),rel=relative(root,p);
    if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('自动接入仅支持项目内目录。');
    return p;
  };
  function chooseFolder(names){
    const exact=choose(root,names);
    if(exact)return exact;
    const matches=readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory()&&!e.name.startsWith('.')&&
      names.includes(e.name.toLowerCase().split(/[-_.]/).at(-1))&&existsSync(join(root,e.name,'package.json')));
    return matches.length===1?matches[0].name:'.';
  }
  const front=local(conf.frontend||chooseFolder(['frontend','client','web','ui']));
  const back=local(conf.sourceRoot||chooseFolder(['backend','server','api']));
  const main=conf.main||choose(front,['src/main','src/index','main','index'].flatMap(f=>['tsx','jsx','ts','js'].map(ext=>f+'.'+ext)));
  if(!conf.factory){
    const {registerService}=await import('./service-project.mjs');
    const id=await registerService({root,front,back,main,conf,alias:process.argv.find(x=>x.startsWith('--id='))?.slice(5)});
    if(id)return id;
  }
  const entry=conf.entry||choose(back,['app.py','main.py','app/__init__.py','server.py']);
  if(!main||!entry)throw Error('未识别出 Express 和 SQL 驱动、Maven Spring Boot 或 Flask 工厂。请检查项目根目录或 glassbox.live.json。');
  const factory=conf.factory||entry.replace(/(\/__init__)?\.py$/,'').replaceAll('/','.')+':create_app';
  if(!conf.factory&&!/^def\s+create_app\s*\(/m.test(readFileSync(local(join(back,entry)),'utf8')))
    throw Error('未找到 create_app(config)，请在 glassbox.live.json 中指定后端工厂。');
  const data=createHash('sha256').update(root).update(JSON.stringify(conf));
  const files=[];
  let total=0;
  function collect(dir,isServer){
    for(const f of readdirSync(dir,{withFileTypes:true})){
      if(f.isSymbolicLink()||f.name.startsWith('.')||/^(node_modules|venv|env|__pycache__|dist|build|tests?|coverage|uploads|migrations|staticfiles)$/i.test(f.name))continue;
      const p=join(dir,f.name);
      if(f.isDirectory()){collect(p,isServer);continue}
      if(!f.isFile()||!(isServer?/\.(py|sql)$/:/\.(css|html|js|jsx|ts|tsx|vue|json|svg|png|jpe?g)$/).test(f.name))continue;
      if((total+=statSync(p).size)>50000000)throw Error('自动识别的目录超过 50 MB，请使用 register.mjs 指定范围。');
      data.update(p).update(readFileSync(p));
      if(isServer)files.push(relative(back,p).split(sep).join('/'));
    }
  }
  collect(front,false);collect(back,true);
  const slug='local-'+data.digest('hex').slice(0,16);
  const saved=join(repo,'.workbench','live-'+slug);
  if(['registered.json','worker.json','app.json'].every(f=>existsSync(join(saved,f))))return slug;
  const hints=['.venv/Scripts/python.exe','venv/Scripts/python.exe','.venv/bin/python','venv/bin/python'];
  const pythonExe=conf.pythonExe?local(conf.pythonExe):[back,root].flatMap(p=>hints.map(f=>join(p,f))).find(existsSync);
  const profile={name:conf.name||basename(root),sourceRoot:back,files:conf.files||files,entry,factory,
    schema:conf.schema,watch:conf.watch,pythonExe,
    factoryRoot:conf.factoryRoot?local(conf.factoryRoot):undefined,pythonPaths:conf.pythonPaths?.map(local)};
  const temp=mkdtempSync(join(tmpdir(),'gb-open-')),file=join(temp,'profile.json');
  try{
    writeFileSync(file,JSON.stringify(profile),{flag:'wx'});
    const html=choose(front,['index.html','public/index.html']);
    const mount=conf.mount||(html&&readFileSync(join(front,html),'utf8').match(/id=["'](root|app)["']/)?.[1])||
      (existsSync(join(front,'src','App.vue'))?'app':'root');
    const result=spawnSync(process.execPath,[join(repo,'integrations/live/register.mjs'),slug,front,main,file,
      '--mount='+mount,'--api-origin='+(conf.apiOrigin||'http://localhost:5000')],{encoding:'utf8',windowsHide:true});
    if(result.status!==0)throw Error(result.stderr.trim()||'接入失败。');
  }finally{if(existsSync(file))unlinkSync(file);rmdirSync(temp)}
  return slug;
}
try{console.log(await open(process.argv[2]))}catch(e){console.error(e.message);process.exitCode=1}
