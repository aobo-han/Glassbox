// Build an application, never execute its npm scripts, Vite config or plugins.
// A package contains application sources and executable code; build only trusted
// browser projects. All paths in the source index are relative to this project.
import {build} from 'esbuild';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import {readFile,realpath,stat,writeFile} from 'node:fs/promises';
import {basename,dirname,extname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {instrument} from './instrument.mjs';
import {compileSfc} from './vue/plugin.mjs';
import {normalize} from '../studio/pack/schema.js';

const usage='node integrations/pack.mjs <项目目录> <入口脚本> <输出.glassbox.json> [--mount=app] [--name=项目名] [--settle=400]';
const digest=x=>createHash('sha256').update(x).digest('hex');
const js=/\.(?:[cm]?[jt]s|[jt]sx)$/i;
const media=/\.(?:png|jpe?g|gif|webp|avif|svg|woff2?|ttf|ico)$/i;
const hidden=/(?:^|\/)(?:\.|(?:secrets?|credentials?|private[-_]key|api[-_]key|service[-_]?account|passwords?)(?:[-_.\/]|$))/i;
const credential=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:\b(?:secret|password|api[_-]?key|access[_-]?token|authorization|private[_-]?key)\b["']?\s*[:=]\s*["'][^"'\r\n]+["'])|(?:\bsk-|github_pat_)[\w-]{16,})/i;
function ensure(ok,msg){if(!ok)throw Error(msg)}
const unix=f=>f.split(sep).join('/');

async function main(){
  const {positionals:[folder,entryPath,out,...extra],values}=parseArgs({allowPositionals:true,options:{
    'api-base':{type:'string'},help:{type:'boolean'},live:{type:'boolean'},mount:{type:'string'},name:{type:'string'},settle:{type:'string',default:'400'}
  }});
  if(values.help){console.log(usage);return}
  ensure(folder&&entryPath&&out&&!extra.length&&/\.glassbox\.json$/i.test(out),usage);
  const root=await realpath(folder);
  const settle=Number(values.settle);
  ensure(Number.isInteger(settle)&&settle>=180&&settle<=2600,'静置时间应为 180–2600 毫秒');
  const rel=path=>unix(relative(root,path));
  const entry=rel(await realpath(resolve(root,entryPath)));
  const inProject=f=>!!f&&!isAbsolute(f)&&f!=='..'&&!f.startsWith('../')&&!f.split('/').includes('node_modules');
  ensure(inProject(entry)&&js.test(entry)&&!hidden.test(entry),'入口须为项目内的 JS、JSX、TS 或 TSX 脚本');
  const sources=Object.create(null),styles=new Map();
  let textSize=0,vue=false,react=false;
  // onLoad sees only files reached by the bundler. Never enumerate the tree
  // or record a third-party dependency as application source.
  const plugin={name:'glassbox-local',setup(builder){
    builder.onResolve({filter:/^gb:inline-style$/},({importer})=>({
      path:importer,namespace:'inline-style',sideEffects:true
    }));
    builder.onLoad({filter:/.*/,namespace:'inline-style'},({path})=>({
      contents:styles.get(path),resolveDir:dirname(path),loader:'css'
    }));
    builder.onLoad({filter:/.*/,namespace:'file'},async({path})=>{
      const physical=await realpath(path);
      const file=rel(physical);
      const vendor=unix(physical).split('/').includes('node_modules');
      if(vendor){
        if(/(?:^|\/)node_modules\/(?:vue|@vue\/runtime-core)\//.test(unix(physical)))vue=true;
        if(/(?:^|\/)node_modules\/react\//.test(unix(physical)))react=true;
        return;
      }
      ensure(inProject(file),'拒绝引入项目目录外的文件');
      ensure(!hidden.test(file)&&!file.endsWith('.glassbox.json'),'请移除隐藏文件、敏感配置或采集包的引用');
      if(media.test(file)){
        ensure((await stat(physical)).size<8*1024*1024,'单个媒体资源须小于 8 MiB');
        return {loader:'dataurl',contents:await readFile(physical)};
      }
      ensure(js.test(file)||/\.(vue|css|json)$/i.test(file),'不支持此类源码：'+file);
      ensure((await stat(physical)).size<2_000_000,'单个源码文件须小于 2 MB');
      const source=(await readFile(physical,'utf8')).replaceAll('\r\n','\n');
      ensure(!credential.test(source),'发现疑似凭证，请先移除并使用演示数据：'+file);
      sources[file]=source;textSize+=source.length;
      ensure(textSize<2_000_000&&Object.keys(sources).length<=200,'可达源码超过 200 个文件或 200 万字符');
      if(file.endsWith('.vue')){
        vue=true;
        const sfc=compileSfc(source,file,instrument);
        const imports=sfc.styleImports.map(f=>'import '+JSON.stringify(f)+';');
        if(sfc.css){styles.set(path,sfc.css);imports.push('import "gb:inline-style";')}
        return {loader:sfc.loader,contents:imports.join('\n')+'\n'+sfc.contents};
      }
      if(values.live&&file.endsWith('.css')&&(/@tailwind\s/.test(source)||/@import\s+["']tailwindcss["']\s*;/.test(source))){
        const {compileTailwind}=await import('./tailwind-live.mjs');
        return {loader:'css',contents:await compileTailwind(source,path,root)};
      }
      if(!js.test(file))return {loader:extname(file).slice(1),contents:source};
      const typedJS=values.live&&/\.[cm]?jsx?$/i.test(file)&&/^\s*(?:import|export)\s+type\s+(?:\{|[\w$]+\s*=)/m.test(source);
      const loader=typedJS||/\.tsx$/i.test(file)?'tsx':/\.[cm]?ts$/i.test(file)?'ts':/\.[cm]js$/i.test(file)?'js':'jsx';
      // Keep upstream text and line numbers; opaque frames cannot use pushState.
      const code=values.live?source
        // Preserve explicit loopback defaults. Some clients include /api
        // in their paths, others include it in the environment variable.
        .replace(/\bimport\.meta\.env\.VITE_API_URL\s*(?:\|\||\?\?)\s*(["'])(http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[\w/-]*)?)\1/g,
          (full,quote,local)=>values['api-base']?full:JSON.stringify(local))
        .replace(/\b(?:BrowserRouter|HashRouter)\b/g,'MemoryRouter')
        .replace(/\bcreateBrowserRouter\b/g,'createMemoryRouter')
        .replace(/\bcreateWeb(?:Hash)?History\b/g,'createMemoryHistory'):source;
      return {loader,contents:instrument(code,file,{lang:loader,browserInterop:values.live})};
    });
  }};
  const result=await build({
    entryPoints:[join(root,entry)],absWorkingDir:root,bundle:true,platform:'browser',format:'iife',
    outfile:'bundle.js',write:false,metafile:true,jsx:'automatic',logLevel:'silent',charset:'utf8',
    // In type:module projects esbuild applies Node's default CJS import
    // semantics. Use redux-persist's matching ESM subpaths for browser imports.
    minify:true,legalComments:'inline',plugins:[plugin],alias:{'@':join(root,'src'),
      ...(values.live?{'redux-persist/lib':'redux-persist/es'}:{})},
    define:{'process.env.NODE_ENV':'"development"','import.meta.env.MODE':'"development"',...(values.live?{
      process:JSON.stringify({browser:true,env:{NODE_ENV:'development',REACT_APP_API_BASE:values['api-base']||'/api',REACT_APP_API_URL:values['api-base']||'/api'}}),
      'process.env':'{}','process.env.REACT_APP_API_BASE':JSON.stringify(values['api-base']||'/api')}:{}),
      ...(values.live?{'import.meta.env':'{}','import.meta.env.VITE_API_URL':JSON.stringify(values['api-base']||'/api'),'import.meta.env.VITE_API_BASE_URL':JSON.stringify(values['api-base']||''),'process.env.REACT_APP_API_URL':JSON.stringify(values['api-base']||'')}:{}),
      'import.meta.env.DEV':'true','import.meta.env.PROD':'false','import.meta.env.BASE_URL':'"/"',
      __VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'}
  });
  const dependencies=[];
  for(const [from,{imports}] of Object.entries(result.metafile.inputs)){
    if(!Object.hasOwn(sources,from))continue;
    for(const {path:to,original} of imports){
      if(!original||!Object.hasOwn(sources,to))continue;
      const line=sources[from].split('\n').findIndex(l=>l.includes('"'+original+'"')||l.includes("'"+original+"'"))+1;
      if(line)dependencies.push({from,to,line});
    }
  }
  const mount=values.mount??(vue?'app':'root');
  ensure(/^[a-zA-Z][\w-]{0,80}$/.test(mount),'挂载点须为元素 id，不带 #');
  const html=`<div id="${mount}"></div>`;
  const script=result.outputFiles.find(f=>f.path.endsWith('.js'))?.text;
  let css=result.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
  if(values.live)css=css.replace(/@import\s+(?:url\()?["']?(?:https?:|\/\/)[^;]+;/gi,'')
    .replace(/url\(\s*["']?(?:https?:|\/\/)[^)]*\)/gi,'none');
  ensure(script&&css.length<=2000000,'未生成可执行脚本，或 CSS 超过 200 万字符');
  ensure(!/(?:@import\s|url\(\s*["']?(?:https?:|\/\/))/i.test(css),'样式表依赖外部资源，请改用本地引用');
  const name=values.name||basename(root);
  const sorted=Object.fromEntries(Object.entries(sources).sort(([a],[b])=>a.localeCompare(b)));
  const project={format:'glassbox-project@1',name,framework:[vue&&'Vue',react&&'React'].filter(Boolean).join(' + ')||'JavaScript',
    origin:'local:'+digest(root).slice(0,20),entry,revision:digest(JSON.stringify([sorted,html,script,css])),
    html,css,js:script,sources:sorted,dependencies,settle,runs:[]};
  const text=JSON.stringify(project);
  ensure(Buffer.byteLength(text)<=32*1024*1024,'采集包超过 32 MiB，请缩小入口或精简资源');
  await normalize(project);
  await writeFile(out,text,{flag:'wx'});
  console.log(name+' · '+project.framework+' · '+Object.keys(sorted).length+' 个源文件 · '+dependencies.length+' 处引用');
  console.log('已生成 '+resolve(out)+'，可在「打开项目」选择。包中包含源码与构建，请仅在本机使用。');
}
main().catch(e=>{
  // Esbuild's formatted output may include source snippets. Do not echo them.
  console.error(e.code==='EEXIST'?'输出文件已存在，请更换输出文件名。':e.errors?.[0]?.text||e.message);
  process.exitCode=1;
});
