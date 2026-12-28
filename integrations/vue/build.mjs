import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join,relative,sep} from 'node:path';
import {readFileSync} from 'node:fs';
import {compileSfc} from './plugin.mjs';
const checkout=fileURLToPath(new URL('../../.workbench/vue/',import.meta.url));
const require=createRequire(join(checkout,'package.json'));
const esbuild=require('esbuild');
const repo=join(checkout,'repo');
const subdir='examples/composition/chat';
const root=join(repo,subdir);
const revision='d56222431b91e1927459f7f463e74bb43158ef2b';
const read=file=>readFileSync(file,'utf8').replaceAll('\r\n','\n');
const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
const rel=file=>relative(root,file).split(sep).join('/');

export async function build(instrumented=true,{originalStyle=false}={}){
  if(git('rev-parse','HEAD')!==revision||git('status','--porcelain','--',subdir,'LICENSE'))
    throw Error('Vuex 源版本不匹配或存在修改，请用固定的 v4.1.0 干净检出。');
  const {instrument}=instrumented?await import('../instrument.mjs'):{};
  const files=git('ls-files','--',subdir).split(/\r?\n/).map(f=>f.slice(subdir.length+1));
  // Use original CSS solely for upstream reference measurements. The evidence
  // bundle contains our local stylesheet and no external font requests.
  const sources=Object.fromEntries(files.filter(f=>/\.(js|vue)$/.test(f)).map(f=>[f,read(join(root,f))]));
  const css=read(originalStyle?join(root,'css/chat.css'):new URL('chat.css',import.meta.url));
  const plugin={name:'glassbox-vue',setup(builder){
    builder.onLoad({filter:/\.(js|vue)$/},({path})=>{
      const file=rel(path);
      if(!Object.hasOwn(sources,file))return;
      const src=sources[file];
      return {loader:'js',contents:file.endsWith('.vue')
        ?compileSfc(src,file,instrument).contents
        :instrument?instrument(src,file,{offset:0,lang:'js'}):src};
    });
  }};
  const output=await esbuild.build({
    entryPoints:[join(root,'app.js')],absWorkingDir:root,platform:'browser',format:'iife',
    alias:{vuex:join(checkout,'node_modules/vuex/dist/vuex.esm-bundler.js')},
    bundle:true,write:false,minify:true,plugins:[plugin],metafile:true,
    define:{'process.env.NODE_ENV':'"production"',__VUE_OPTIONS_API__:'true',
      __VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'}
  });
  const dependencies=[];
  for(const [file,input] of Object.entries(output.metafile.inputs)){
    if(!Object.hasOwn(sources,file))continue;
    for(const {path:to,original} of input.imports){
      if(!Object.hasOwn(sources,to)||!original)continue;
      const line=sources[file].split('\n').findIndex(line=>line.includes("'"+original+"'")||line.includes('"'+original+'"'))+1;
      if(line)dependencies.push({from:file,to,line});
    }
  }
  return {name:'Vuex · 会话与未读',framework:'Vue 3.5.25 + Vuex 4.1.0',
    origin:'https://github.com/vuejs/vuex',revision,license:'MIT',entry:'app.js',
    upstreamPath:subdir,licenseText:licenseText(),sources,dependencies,
    html:'<div id="app"></div>',js:output.outputFiles[0].text,css,settle:220};
}
export function licenseText(){
  return [
    'Vuex Chat + Vuex 4.1.0',read(join(repo,'LICENSE')),
    'Vue 3.5.25',read(join(checkout,'node_modules/vue/LICENSE')),
    '@vue/devtools-api 6.6.4',read(new URL('DEVTOOLS-LICENSE.txt',import.meta.url))
  ].join('\n');
}
