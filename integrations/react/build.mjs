import {build as bundle} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,relative,resolve,sep,extname} from 'node:path';
import {execFileSync} from 'node:child_process';

const checkout=fileURLToPath(new URL('../../.workbench/react/upstream/',import.meta.url));
const slash=path=>path.split(sep).join('/');
const revision='069c143463023c53252881a4105a22c80d2001c4';
const entry='src/index.tsx';

export async function build(instrumented=true){
  const git=(...args)=>execFileSync('git',['-C',checkout,...args],{encoding:'utf8'}).trim();
  if(git('rev-parse','HEAD')!==revision||git('status','--porcelain','--','src','tsconfig.json'))
    throw Error('React checkout 必须为原始固定版本');
  const instrument=instrumented?(await import('../instrument.mjs')).instrument:null;
  const sources={};
  const config={
    absWorkingDir:checkout,entryPoints:[entry],bundle:true,platform:'browser',format:'iife',
    nodePaths:[fileURLToPath(new URL('./runtime/node_modules/',import.meta.url))],
    write:false,metafile:true,charset:'utf8',jsx:'automatic',minify:true,legalComments:'inline',
    define:{'process.env.NODE_ENV':'"development"'},
    alias:{'styled-components/macro':'styled-components'},
    loader:{'.webp':'dataurl','.jpg':'dataurl','.png':'dataurl','.svg':'dataurl'},
    plugins:[{name:'glassbox-react',setup(api){
      api.onLoad({filter:/\.tsx?$/},async({path})=>{
        const file=slash(relative(checkout,path));
        if(!file.startsWith('src/'))return;
        const original=await readFile(path,'utf8');
        sources[file]=original;
        let contents=instrument&&!/(?:^|\/)style(?:\/|\.)/.test(file)?instrument(original,file,{offset:0}):original;
        // Convert CRA's root-relative dynamic asset context to an esbuild glob.
        // The change only affects WebP resource paths, not function or line locations.
        const pathToAssets=slash(relative(dirname(path),resolve(checkout,'src/static/products')));
        contents=contents.replaceAll('require(`static/products/','require(`'+pathToAssets+'/');
        return {contents,loader:extname(path).slice(1)};
      });
    }}]
  };
  const output=await bundle(config);
  const dependencies=[];
  for(const [from,input] of Object.entries(output.metafile.inputs)){
    if(!sources[from])continue;
    for(const {path:to,original} of input.imports){
      if(to.startsWith('src/')&&to.endsWith('.json'))sources[to]=await readFile(resolve(checkout,to),'utf8');
      if(!sources[to]||!original)continue;
      const pos=sources[from].split('\n').findIndex(l=>l.includes("'"+original+"'")||l.includes('"'+original+'"'));
      if(pos>=0)dependencies.push({from,to,line:pos+1});
    }
  }
  return {name:'React Shopping Cart',framework:'React 18 · TypeScript · Context',
    origin:'https://github.com/jeffersonRibeiro/react-shopping-cart',revision,
    license:'MIT (upstream README)',entry,sources:Object.fromEntries(Object.entries(sources).sort()),
    dependencies,html:'<div id="root"></div>',js:output.outputFiles[0].text,css:'',settle:380};
}
