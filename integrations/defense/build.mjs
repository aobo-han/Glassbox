import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const here=fileURLToPath(new URL('.',import.meta.url));
const out=fileURLToPath(new URL('../../dist/Glassbox/',import.meta.url));
const skill='.agents/skills/glassbox/';
const text=name=>readFile(join(here,name),'utf8');
async function bundle(file,platform){
  const result=await build({absWorkingDir:here,entryPoints:[file],write:false,bundle:true,
    platform,format:platform==='node'?'esm':'iife',target:platform==='node'?'node18':'es2022',charset:'utf8'});
  return result.outputFiles[0].text;
}
const [template,styles,mark,script,reader,guide,instructions]=await Promise.all([
  text('page.html'),text('page.css'),text('../../glassbox/mark.svg'),bundle('page.js','browser'),
  bundle('read.mjs','node'),text('START.txt'),text('glassbox/SKILL.md')
]);
const html=template.replace('/* styles */',()=>styles).replace('<!-- mark -->',()=>mark)
  .replace('/* script */',()=>script.replace(/<\/script/gi,'<\\/script'));
// Enumerate every public file. Never archive an existing directory wholesale.
const files=new Map([['Glassbox.html',html],['START.txt',guide],
  [skill+'SKILL.md',instructions],[skill+'scripts/read.mjs',reader]]);
await mkdir(join(out,skill,'scripts'),{recursive:true});
for(const [name,data] of files)await writeFile(join(out,name),data);
const zip=join(out,'..','Glassbox-Defense.zip');
execFileSync(process.platform==='win32'?'python':'python3',['-c',`
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    for name in sys.argv[2:]:
        z.write(name, name)
`,zip,...files.keys()],{cwd:out,windowsHide:true});
console.log(zip);
