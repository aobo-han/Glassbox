import {createRequire} from 'node:module';
import {realpathSync,readFileSync,readdirSync,lstatSync} from 'node:fs';
import {dirname,extname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {instrument} from '../integrations/instrument.mjs';

const slash=file=>file.split(sep).join('/');
const script=/\.[cm]?[jt]sx?$/i;
const assets=['svg','png','ico','jpg','jpeg','webp','gif','avif','woff','woff2','ttf','otf'];
const media=file=>assets.includes(extname(file).slice(1).toLowerCase());
const inside=(base,path)=>{
  const file=relative(base,path);
  return !isAbsolute(file)&&file!=='..'&&!file.startsWith('..'+sep);
};

function localPackage(root,dir,name){
  try{
    const req=createRequire(join(dir,'package.json'));
    // Some plugins hide package.json behind their exports map. Follow the
    // same local node_modules search order, including pnpm workspace links.
    const manifest=req.resolve.paths(name)?.filter(d=>inside(root,d)).map(d=>join(d,name,'package.json'))
      .find(p=>lstatSync(p,{throwIfNoEntry:false})?.isFile());
    if(!manifest)return;
    const pkg=realpathSync(manifest);
    if(!inside(root,pkg)||!slash(relative(root,pkg)).split('/').includes('node_modules'))return;
    const {main,exports}=JSON.parse(readFileSync(pkg,'utf8'));
    const rootEntry=typeof exports==='string'?exports:exports?.['.'];
    const entry=typeof rootEntry==='string'?rootEntry:rootEntry?.import??rootEntry?.default;
    const path=realpathSync(resolve(dirname(pkg),typeof entry==='string'?entry:entry?.default||main));
    if(inside(dirname(pkg),path))return path;
  }catch{return}
}

// Do not give the page a filesystem-backed static server. The two contexts
// share the same bounded, immutable bytes for public images and fonts.
function addMedia(dir,baseline,observed){
  let left=20*1024*1024,remaining=1200;
  const base=join(dir,'public');
  if(!lstatSync(base,{throwIfNoEntry:false})?.isDirectory())return;
  function visit(folder){
    for(const item of readdirSync(folder,{withFileTypes:true})){
      if(--remaining<0||left<=0)return;
      if(item.name.startsWith('.')||item.name==='node_modules'||item.isSymbolicLink())continue;
      const path=join(folder,item.name);
      if(item.isDirectory()){visit(path);continue}
      if(!item.isFile()||!media(path)||lstatSync(path).size>left)continue;
      const name=slash(relative(base,path));
      if(baseline.has(name)||observed.has(name))continue;
      const bytes=readFileSync(path);
      left-=bytes.length;
      baseline.set(name,bytes);
      observed.set(name,bytes);
    }
  }
  visit(base);
}

function moduleEntry(html){
  const scripts=html.match(/<script\b[^>]*>/gi)||[];
  if(scripts.length!==1||!/\stype\s*=\s*["']module["']/i.test(scripts[0]))return;
  const src=scripts[0].match(/\ssrc\s*=\s*["']([^"']+)["']/i)?.[1];
  if(!src||!/^(?!\/\/)[\w./-]+\.[cm]?[tj]sx?$/.test(src))return;
  return {tag:scripts[0],src};
}

// The common single-module HTML case avoids two Rollup walks through the
// same dependencies. Keep code splitting and execute the original entry.
async function bundle(build,dir,html,{tag,src},load,maps){
  const outdir=join(dir,'glassbox-output');
  const output=await build({
    absWorkingDir:dir,bundle:true,platform:'browser',format:'esm',splitting:true,
    entryPoints:{app:src.replace(/^\//,'')},outdir,write:false,jsx:'automatic',logLevel:'silent',
    sourcemap:maps?'external':false,sourcesContent:false,
    loader:Object.fromEntries(assets.map(ext=>['.'+ext,'file'])),
    define:{'process.env.NODE_ENV':'"production"',
      'import.meta.env':JSON.stringify({MODE:'production',BASE_URL:'/',PROD:true,DEV:false,SSR:false})},
    plugins:[{name:'glassbox-snapshot',setup(api){
      api.onResolve({filter:/^\//},args=>args.kind==='url-token'?{external:true}:undefined);
      api.onLoad({filter:/./},({path})=>{
        const contents=load(path);
        if(contents===undefined)return;
        const loader=extname(path).slice(1).replace(/^[cm]([jt]s)$/,'$1');
        return {contents,loader,resolveDir:dirname(path)};
      });
    }}]
  });
  const pages=new Map(output.outputFiles.map(file=>[slash(relative(outdir,file.path)),Buffer.from(file.contents)]));
  const css=pages.has('app.css')?'<link rel="stylesheet" href="/app.css">':'';
  pages.set('index.html',Buffer.from(html.replace(tag,css+tag.replace(src,'/app.js'))));
  return pages;
}

// The child process runs the project's installed bundler only after confirmation.
// Both builds use the same snapshot; never use the project's config, proxy,
// npm scripts, env files, output directory or a listening dev server.
export async function buildPages(root,project,entry,signal,{journey=false}={}){
  signal?.throwIfAborted();
  root=realpathSync(root);
  const index=resolve(root,entry);
  if(!Object.hasOwn(project.sources,entry)||slash(relative(root,index))!==entry||
     !inside(root,index)||!inside(root,realpathSync(index)))throw Error('无效的前端入口。');
  const dir=dirname(index);
  const html=project.sources[entry],main=moduleEntry(html);
  const prefix=entry.slice(0,-'index.html'.length);
  const vue=journey&&Object.keys(project.sources).some(file=>file.startsWith(prefix)&&file.endsWith('.vue'));
  const vite=localPackage(root,dir,'vite');
  const fast=!vue&&main&&(localPackage(root,dir,'esbuild')||vite&&localPackage(root,dirname(vite),'esbuild'));
  if(!fast&&!vite)throw Error('找不到可用的本地 Vite。请在前端目录安装项目依赖，并检查 Node.js 版本。');
  const {build}=await import(pathToFileURL(fast||vite).href);
  // Compile single-file components with the project's installed Vue plugin
  // only. Its mappings compose with Vite's TypeScript and chunk source maps.
  const plugins=[];
  if(vue){
    const path=localPackage(root,dir,'@vitejs/plugin-vue');
    if(!path)throw Error('Vue 页面需要前端工程安装 @vitejs/plugin-vue。');
    const {default:plugin}=await import(pathToFileURL(path).href);
    plugins.push(plugin());
  }
  async function compile(observe){
    const snapshot={
      name:'glassbox-snapshot',enforce:'pre',
      load(id){
        signal?.throwIfAborted();
        if(!isAbsolute(id))return;
        const path=id.split('?')[0];
        if(!inside(root,path)||!inside(root,realpathSync.native(path)))throw Error('构建引用了工程外的文件。');
        const file=slash(relative(root,path));
        if(file.split('/').includes('node_modules'))return;
        if(!Object.hasOwn(project.sources,file)){
          if((media(file)||file.endsWith('.json'))&&!file.split('/').some(p=>p.startsWith('.')))return;
          throw Error('文件不在源码快照中：'+file);
        }
        if(id!==path)return;
        const source=project.sources[file];
        return observe&&script.test(file)?instrument(source,file,{observe:true}):source;
      }
    };
    if(fast)return bundle(build,dir,html,main,snapshot.load,journey);
    const output=await build({
      root:dir,configFile:false,envFile:false,publicDir:false,logLevel:'silent',
      plugins:[snapshot,...plugins],esbuild:{jsx:'automatic'},css:{postcss:{plugins:[]}},
      build:{write:false,copyPublicDir:false,minify:false,reportCompressedSize:false,sourcemap:journey?'hidden':false,
        rollupOptions:{input:index,onwarn(){}}}
    });
    signal?.throwIfAborted();
    const pages=new Map();
    for(const chunk of output.output){
      pages.set(chunk.fileName,Buffer.from(chunk.type==='chunk'?chunk.code:chunk.source));
    }
    if(!pages.has('index.html'))throw Error('未生成页面入口。');
    return pages;
  }
  // For a multi-request session, use the original code and map the browser's
  // stack back to source. Never replay a mutating request for a second build.
  const [baseline,observed]=await Promise.all([compile(false),journey?new Map():compile(true)]);
  signal?.throwIfAborted();
  addMedia(dir,baseline,observed);
  return {baseline,observed};
}
