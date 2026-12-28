import {readFileSync,writeFileSync,existsSync,mkdirSync,realpathSync,renameSync,unlinkSync,rmdirSync,mkdtempSync} from 'node:fs';
import {resolve,join,basename,relative,sep,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {sourceInfo} from '../../core/services.mjs';
import {discoverProjectSql} from '../../core/project-schema.mjs';
import {normalize} from '../../studio/pack/schema.js';
import {discoverMesh} from './discovery.mjs';
import {instrument} from '../instrument.mjs';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const work=join(repo,'.workbench');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const json=f=>JSON.parse(readFileSync(f,'utf8'));
const local=f=>/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(f);
function apiConsole(name,routes){
  const dir=join(repo,'integrations/live/console'),entry='glassbox/requests.js';
  const js=readFileSync(join(dir,'requests.js'),'utf8');
  const css=readFileSync(join(dir,'panel.css'),'utf8');
  const html=readFileSync(join(dir,'panel.html'),'utf8');
  return {format:'glassbox-project@1',name,framework:'REST 面板',entry,js:'const routes='+JSON.stringify(routes)+';\n'+instrument(js,entry),
    css,html,revision:hash([routes,js,css,html]),origin:'local:rest-panel',settle:220,
    sources:{[entry]:js},dependencies:[],runs:[]};
}
export async function registerService({root,front,back,main,conf,alias}){
  let profile;
  const plan=await discoverMesh(root,conf);
  if(plan)({profile,front,main}=plan);
  else for(const dir of new Set([back,root])){
    if(existsSync(join(dir,'pom.xml')))profile=await (await import('../spring/launch.mjs')).discover(dir,{engine:conf.engine});
    if(!profile&&existsSync(join(dir,'package.json')))profile=await (await import('../node-stack/launch.mjs')).discover(dir,{engine:conf.engine});
    if(profile)break;
  }
  if(!profile)return;
  if(!plan){
    if(conf.engine&&conf.engine!==profile.engine)throw Error('配置的数据库与检测到的驱动不一致。');
    if(!['postgresql','mysql'].includes(profile.engine))throw Error('暂未发现 PostgreSQL 或 MySQL 驱动。');
    const watch=conf.watch||[];
    if(!Array.isArray(watch)||watch.length>8||watch.some(s=>!['table','key','field'].every(k=>/^[a-z_]\w{0,63}$/i.test(s[k]||''))))throw Error('watch 配置不正确。');
    profile.watch=watch;
    if(conf.schemaFiles)profile.schemaFiles=conf.schemaFiles;
    if(profile.runtime==='node'){
      profile.projectRoot=root;
      profile.projectSchemaFiles=profile.schemaFiles?.length||conf.schemaFiles?[]:discoverProjectSql(root,profile.sourceRoot);
    }
    if(!Array.isArray(profile.schemaFiles)||profile.schemaFiles.some(f=>typeof f!=='string'||!f.endsWith('.sql')))throw Error('schemaFiles 应为项目内 SQL 文件列表。');
    profile.files=[...new Set([...profile.files,...profile.schemaFiles])];
    for(const dir of ['src/main/resources/','','docs/','api/']){
      const spec=['openapi.yml','openapi.yaml','swagger.yml','swagger.yaml'].map(f=>dir+f).find(f=>existsSync(join(profile.sourceRoot,f)));
      if(spec){profile.files.push(spec);break;}
    }
  }
  const prepare=plan&&!process.argv.includes('--no-prepare')?(await import('./prepare.mjs')).prepare:null;
  if(prepare)front=prepare(plan);
  const info=sourceInfo(profile);
  profile.sourceVersion=info.version;
  const name=String(conf.name||basename(root)).slice(0,60);
  const appRoot=profile.sourceRoot===front;
  const hasUI=main&&(!appRoot||!!conf.main||existsSync(join(front,'index.html'))||existsSync(join(front,'public','index.html')));
  mkdirSync(work,{recursive:true});
  const stage=mkdtempSync(join(work,'staging-'));
  try{
    const output=join(stage,'front.glassbox.json');
    let app;
    if(hasUI){
      const html=['index.html','public/index.html'].map(f=>join(front,f)).find(f=>existsSync(f));
      const mount=conf.mount||(html&&readFileSync(html,'utf8').match(/id=["'](root|app)["']/)?.[1]);
      execFileSync(process.execPath,[join(repo,'integrations/pack.mjs'),front,main,output,'--live','--name='+name,...(plan?.apiBase?['--api-base='+plan.apiBase]:[]),...(mount?['--mount='+mount]:[])],
        {stdio:['ignore','pipe','inherit'],windowsHide:true});
      app=json(output);unlinkSync(output);
    }else app=apiConsole(name,info.routes);
    const origins=new Set(plan?.apiBase?[new URL(plan.apiBase).origin]:[]);
    for(const code of Object.values(app.sources))for(const hit of code.matchAll(/http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/g))origins.add(hit[0]);
    if(conf.apiOrigin){
      if(!local(conf.apiOrigin))throw Error('仅可配置本机 API origin。');
      origins.add(conf.apiOrigin);
    }
    app.apiOrigins=[...origins];
    // Compile companion portals as separate applications. They share the
    // service graph but never a browser global, storage or source namespace.
    for(const ui of plan?.portals||[]){
      try{
        const dir=prepare?prepare({front:ui.front,profile:{services:[]}}):ui.front;
        const html=['index.html','public/index.html'].map(f=>join(dir,f)).find(f=>existsSync(f));
        const mount=html&&readFileSync(html,'utf8').match(/id=["'](root|app)["']/)?.[1];
        execFileSync(process.execPath,[join(repo,'integrations/pack.mjs'),dir,ui.main,output,'--live','--name='+ui.name,
          ...(plan.apiBase?['--api-base='+plan.apiBase]:[]),...(mount?['--mount='+mount]:[])],{windowsHide:true,stdio:['ignore','pipe','inherit']});
        const other=json(output);
        const prefix='portals/'+ui.name+'/';
        const sources=Object.fromEntries(Object.entries(other.sources).map(([file,code])=>[prefix+file,code]));
        const {name:label,js,css,html:markup,settle,entry,revision}=other;
        const apiOrigins=new Set(origins);
        for(const code of Object.values(sources))for(const hit of code.matchAll(/http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/g))apiOrigins.add(hit[0]);
        const portals=[...app.portals||[],{label,prefix,entry,js,css,html:markup,settle,apiOrigins:[...apiOrigins]}];
        const all={...app.sources,...sources};
        const candidate={...app,portals,sources:all,primary:plan.name,revision:hash([app.revision,revision]),
          dependencies:[...app.dependencies,...other.dependencies.map(d=>({...d,from:prefix+d.from,to:prefix+d.to}))]};
        if(Buffer.byteLength(JSON.stringify(candidate))>32*1024*1024)throw Error('联合前端超出容量');
        await normalize({...candidate,sources:{...all,...info.sources}});
        app=candidate;
      }catch{console.error('附加前端 '+ui.name+' 未能构建，仅保留可用入口。')}
      finally{if(existsSync(output))unlinkSync(output)}
    }
    const combined={...app.sources};
    for(const [file,content] of Object.entries(info.sources))combined['server/'+file]=content;
    await normalize({...app,sources:combined});
    const version=hash([profile,app.revision,app.apiOrigins]);
    const id=alias||'local-'+version.slice(0,16);
    if(!/^[a-z][a-z0-9-]{0,49}$/.test(id)||['react','vue','taskflow'].includes(id))throw Error('请选择其他工程标识。');
    const target=join(work,'live-'+id);
    if(existsSync(target)){
      if(existsSync(join(target,'registered.json'))&&json(join(target,'registered.json')).version===version)return id;
      if(process.argv.includes('--refresh')&&alias&&existsSync(join(target,'registered.json'))&&
        json(join(target,'registered.json')).id===id&&json(join(target,'worker.json')).sourceRoot===profile.sourceRoot&&
        realpathSync(target)===join(realpathSync(work),'live-'+id)){
        for(const [filename,data] of [['app.json',app],['worker.json',profile],['registered.json',{id,version}]]){
          writeFileSync(join(stage,filename),JSON.stringify(data),{flag:'wx'});
          renameSync(join(stage,filename),join(target,filename));
        }
        return id;
      }
      throw Error('已有同名工程；请省略 --id，或使用新的名称。');
    }
    for(const [filename,data] of [['app.json',app],['worker.json',profile],['registered.json',{id,version}]]){
      writeFileSync(join(stage,filename),JSON.stringify(data),{flag:'wx'});
    }
    renameSync(stage,target);
    return id;
  }finally{
    for(const name of ['front.glassbox.json','app.json','worker.json','registered.json']){
      const f=join(stage,name);if(existsSync(f))unlinkSync(f);
    }
    if(existsSync(stage))rmdirSync(stage);
  }
}
