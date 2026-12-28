// Discover the local application graph without evaluating Compose commands,
// loading .env, starting a container or executing the project's Vite config.
import {readFileSync,realpathSync,existsSync,readdirSync} from 'node:fs';
import {resolve,join,basename,relative,isAbsolute,sep} from 'node:path';
import {parse} from 'yaml';
import {discover} from '../node-stack/launch.mjs';
const exists=(dir,f)=>existsSync(join(dir,f));
function inside(root,f){
  const path=realpathSync(resolve(root,f)),rel=relative(root,path);
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))throw Error('微服务目录必须位于本机项目根目录内。');
  return path;
}
function vars(values){
  return Array.isArray(values)?Object.fromEntries(values.flatMap(line=>{
    const i=String(line).indexOf('=');return i>0?[[line.slice(0,i),line.slice(i+1)]]:[];
  })):values||{};
}
function locations(root,services){
  const set=new Map();
  for(const [name,def] of Object.entries(services)){
    const path=typeof def?.build==='string'?def.build:def?.build?.context;
    if(!path||typeof path!=='string'||path.includes('$')||!exists(root,path))continue;
    const dir=inside(root,path);
    const docker=def.build?.dockerfile;
    const chosen=docker&&docker.includes('/')&&exists(dir,docker)?inside(root,join(relative(root,dir),docker.slice(0,docker.lastIndexOf('/')))):dir;
    if(exists(chosen,'package.json'))set.set(chosen,{name,def});
  }
  if(set.size>=2)return set;
  function scan(dir,depth){
    for(const e of readdirSync(dir,{withFileTypes:true})){
      if(!e.isDirectory()||e.name.startsWith('.')||/^(node_modules|target|venv|dist|build|vendor|coverage|tests?|public|src)$/i.test(e.name))continue;
      const child=join(dir,e.name);
      if(exists(child,'package.json')&&!set.has(child))set.set(child,{name:e.name,def:{}});
      else if(depth&&/^(services|microservices|backend|apps|packages)$/i.test(e.name))scan(child,depth-1);
    }
  }
  scan(root,2);
  return set;
}
function prefix(front,gateway){
  for(const f of ['vite.config.js','vite.config.ts','vite.config.mjs']){
    if(!exists(front,f))continue;
    const src=readFileSync(inside(front,f),'utf8');
    const m=src.match(/['"](\/[\w/-]+)['"]\s*:\s*\{\s*target:\s*['"]http:\/\/([^:'"/]+)(?::\d+)?['"]([\s\S]{0,420}?)\}/);
    if(!m||!gateway.hosts.includes(m[2]))continue;
    const from=m[1];
    if(m[3].includes('replace(/^'+from.replaceAll('/','\\/'))&&/,\s*['"]['"]\s*\)/.test(m[3]))return from;
  }
  return '';
}
export async function discoverMesh(root,conf={}){
  const compose=['compose.yaml','compose.yml','docker-compose.yml','docker-compose.yaml'].find(f=>exists(root,f));
  const defs=compose?parse(readFileSync(inside(root,compose),'utf8'),{maxAliasCount:50})?.services||{}:{};
  const services=[],fronts=[],envs=new Map();
  for(const [dir,{name,def}] of locations(root,defs)){
    if(!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(name))continue;
    const pkg=JSON.parse(readFileSync(inside(dir,'package.json'),'utf8').replace(/^\uFEFF/,''));
    const deps={...pkg.dependencies,...pkg.devDependencies};
    if(deps.react||deps.vue){
      const main=['src/main','src/index','main','index'].flatMap(f=>['tsx','jsx','ts','js'].map(ext=>f+'.'+ext)).find(f=>exists(dir,f));
      if(main)fronts.push({front:dir,main,name,def});
    }
    const p=await discover(dir);
    if(!p)continue;
    if(['mysql','postgresql'].includes(p.engine)&&exists(dir,'glassbox-fixture.sql')){
      p.fixture='glassbox-fixture.sql';
      p.files=[...new Set([...p.files,p.fixture])];
    }
    const env=vars(def.environment),target=def.ports?.[0];
    const src=readFileSync(inside(dir,p.entry),'utf8');
    const declaredPort=Number(env.PORT||target?.target||String(target||'').split(':').pop()||
      src.match(/(?:listen\(\s*|PORT\s*(?:\|\||=|\?\?)\s*)(\d{2,5})/)?.[1]);
    envs.set(name,env);
    services.push({...p,name,declaredPort:declaredPort||null,hosts:[...new Set([name,basename(dir),def.container_name].filter(Boolean))],env:{}});
  }
  const engines=[...new Set(services.map(s=>s.engine).filter(k=>k!=='none'))];
  if(!fronts.length||services.length<2||!engines.length)return;
  if(services.length>10||new Set(services.map(s=>s.name)).size!==services.length)throw Error('请选择至多 10 个名称不同的微服务。');
  const selected=process.argv.find(x=>x.startsWith('--frontend='))?.slice(11)||conf.frontend;
  const ui=selected?fronts.find(x=>x.name===selected||x.front===resolve(root,selected)):fronts[0];
  if(!ui)throw Error('未找到所选前端。');
  const args={...vars(ui.def.environment),...vars(ui.def.build?.args)};
  const apiBase=Object.entries(args).find(([k,v])=>/^(REACT_APP_API_URL|VITE_API_(BASE_)?URL)$/.test(k)&&/^http:\/\/(?:localhost|127\.0\.0\.1):\d+(?:\/[\w/-]*)?$/.test(v))?.[1];
  const gateway=services.find(s=>apiBase&&s.declaredPort===Number(new URL(apiBase).port))||
    services.find(s=>/gateway|^bff$|^proxy$/i.test(s.name))||services.find(s=>s.engine==='none')||services[0];
  for(const s of services)for(const [key,value] of Object.entries(envs.get(s.name))){
    if(!/^[A-Z][A-Z0-9_]*(?:URL|URI|ENDPOINT)$/.test(key)||!/^http:\/\/[\w.-]+(?::\d+)?(?:\/[\w/-]*)?$/.test(value))continue;
    const u=new URL(value);
    if(services.some(t=>t!==s&&t.hosts.includes(u.hostname)))s.env[key]=value;
  }
  const redis=Object.values(defs).some(d=>/^(?:redis|valkey\/valkey)(?::|$)/.test(d?.image));
  const portals=selected?[]:fronts.filter(x=>x!==ui&&prefix(x.front,gateway)===prefix(ui.front,gateway)).slice(0,3);
  return {front:ui.front,main:conf.main||ui.main,name:ui.name,apiBase,portals,profile:{runtime:'mesh',sourceRoot:root,
    services,gateway:gateway.name,engine:engines.join('+'),strip:prefix(ui.front,gateway),redis}};
}
