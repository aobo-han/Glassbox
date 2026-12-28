import {build} from 'esbuild';
import {copyFile,cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const root=fileURLToPath(new URL('../../',import.meta.url));

// The editor and both assistants run the same isolated worker and reporter.
// Only the editor hosts an interactive, multi-step journey.
export async function buildObserver(out,{journey=false}={}){
  await mkdir(out,{recursive:true});
  await copyFile(join(root,'studio/importer/acorn-LICENSE.txt'),join(out,'acorn-LICENSE.txt'));
  await cp(join(root,'node_modules/playwright-core'),join(out,'playwright-core'),{recursive:true});
  const files=['workspace-reporter.mjs'];
  const entryPoints=['core/observe-worker.mjs'];
  if(journey){
    files.push('observe-asgi.py','observe-node-compile.cjs','observe-node-hook.cjs','GlassboxAgent.java');
    entryPoints.push('core/observe-journey.mjs');
  }
  for(const file of files)await copyFile(join(root,'core',file),join(out,file));
  await build({absWorkingDir:root,entryPoints,bundle:true,platform:'node',
    target:'node24',format:'esm',charset:'utf8',outdir:out,outExtension:{'.js':'.mjs'}});
  const credits=await Promise.all(['@babel/parser','magic-string','@jridgewell/sourcemap-codec'].map(async pkg=>
    pkg+'\n'+await readFile(join(root,'node_modules',pkg,'LICENSE'),'utf8')));
  await writeFile(join(out,'observe-LICENSE.txt'),credits.join('\n'));
}
