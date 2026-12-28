import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,relative,dirname,extname,join,sep} from 'node:path';
import {instrument} from '../../instrument.mjs';

const work=resolve('.workbench/live-react');
const client=join(work,'repo/client');
const server=join(work,'repo/server');
const req=createRequire(join(client,'package.json'));
const postcss=req('postcss'), tailwind=req('tailwindcss');
const sources={};
const baseline=process.argv.includes('--baseline');
const unix=s=>s.split(sep).join('/');
const plugin={name:'school-local',setup(b){
  b.onLoad({filter:/\.(?:js|jsx|css)$/},async({path})=>{
    if(unix(path).includes('/node_modules/'))return;
    const file=unix(relative(client,path));
    const source=(await readFile(path,'utf8')).replaceAll('\r\n','\n');
    sources[file]=source;
    if(extname(path)==='.css'){
      const css=await postcss([tailwind({content:[unix(join(client,'src/**/*.{js,jsx}'))],theme:{extend:{}},plugins:[]})]).process(source,{from:path});
      return {contents:css.css,loader:'css',resolveDir:dirname(path)};
    }
    let adapted=source.replaceAll('BrowserRouter','MemoryRouter');
    const matches=[...adapted.matchAll(/(["'`])(\/assets\/images\/[\w.-]+)\1/g)];
    for(const m of matches){
      const asset=await readFile(join(client,'public',m[2]));
      const mime=m[2].endsWith('.png')?'image/png':'image/jpeg';
      adapted=adapted.replace(m[0],m[1]+`data:${mime};base64,${asset.toString('base64')}`+m[1]);
    }
    return {contents:baseline?adapted:instrument(adapted,file,{lang:'jsx'}),loader:'jsx',resolveDir:dirname(path)};
  });
}};
const result=await build({entryPoints:[join(client,'src/index.js')],absWorkingDir:client,bundle:true,format:'iife',platform:'browser',jsx:'automatic',write:false,metafile:true,outfile:'bundle.js',plugins:[plugin],define:{'process.env.NODE_ENV':'"development"'},logLevel:'warning'});
if(baseline){
  for(const output of result.outputFiles)await writeFile(join(work,'baseline.'+extname(output.path).slice(1)),output.contents);
  console.log('Built uninstrumented baseline');
  process.exit(0);
}
const dependencies=[];
for(const [from,item] of Object.entries(result.metafile.inputs)){
  if(!sources[from])continue;
  for(const {path:to,original} of item.imports){
    if(!sources[to]||!original)continue;
    const line=sources[from].split('\n').findIndex(l=>l.includes('"'+original+'"')||l.includes("'"+original+"'"))+1;
    if(line)dependencies.push({from,to,line});
  }
}
const app={format:'glassbox-project@1',name:'School Management System',entry:'src/index.js',framework:'React',origin:'https://github.com/ArshavineRoy/school-management-system',revision:'350b18df02158207dbc5f0c1013525d94842f171',license:'MIT',licenseText:await readFile(join(work,'repo/LICENSE'),'utf8'),sources,dependencies,html:'<div id="root"></div>',js:result.outputFiles.find(f=>f.path.endsWith('.js')).text,css:result.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'',settle:350,runs:[],apiOrigins:['https://school-pwo2.onrender.com'],demoHint:'Admin: admin@test.com / 123456; select Admin. Synthetic local demo.'};
const files=['app.py',...(await readdir(join(server,'models'))).filter(f=>f.endsWith('.py')).map(f=>'models/'+f)];
const worker={sourceRoot:server,files,entry:'app.py',factory:'school_factory:create_app',factoryRoot:resolve('integrations/live/react'),pythonExe:join(work,'venv/Scripts/python.exe')};
await writeFile(join(work,'app.json'),JSON.stringify(app));
worker.watch=[{"table":"students","key":"id","field":"attendance"},{"table":"students","key":"id","field":"grade"}];
await writeFile(join(work,'worker.json'),JSON.stringify(worker,null,2));
console.log('Prepared',Object.keys(sources).length,'sources');
