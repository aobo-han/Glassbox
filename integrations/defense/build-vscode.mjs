import {build} from 'esbuild';
import {mkdtempDisposableSync} from 'node:fs';
import {copyFile,cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=join(root,'plugins/vscode');
const [html,script]=await Promise.all(['panel.html','panel.js'].map(f=>readFile(join(dir,f),'utf8')));
await mkdir(join(root,'dist'),{recursive:true});
// Package only this build. In particular, old out/playwright-core files from a
// previous version must never leak into the VSIX through its recursive glob.
using stage=mkdtempDisposableSync(join(tmpdir(),'glassbox-vsix-'));
const out=join(stage.path,'out');
await mkdir(out);
for(const file of ['package.json','README.md','icon.svg','.vscodeignore']){
  await copyFile(join(dir,file),join(stage.path,file));
}
await copyFile(join(root,'LICENSE'),join(stage.path,'LICENSE'));
await copyFile(join(root,'studio/importer/acorn-LICENSE.txt'),join(out,'acorn-LICENSE.txt'));
// Keep the browser driver intact (it locates its own support files at runtime).
await cp(join(root,'node_modules/playwright-core'),join(out,'playwright-core'),{recursive:true});
for(const file of ['workspace-reporter.mjs','observe-asgi.py','observe-node-compile.cjs','observe-node-hook.cjs','GlassboxAgent.java']){
  await copyFile(join(root,'core',file),join(out,file));
}
await build({absWorkingDir:root,entryPoints:['core/observe-worker.mjs','core/observe-journey.mjs'],bundle:true,platform:'node',
  target:'node24',format:'esm',charset:'utf8',outdir:out,outExtension:{'.js':'.mjs'}});
const credits=await Promise.all(['@babel/parser','magic-string','@jridgewell/sourcemap-codec'].map(async pkg=>
  pkg+'\n'+await readFile(join(root,'node_modules',pkg,'LICENSE'),'utf8')));
await writeFile(join(out,'observe-LICENSE.txt'),credits.join('\n'));
await build({absWorkingDir:dir,entryPoints:['catalog.mjs'],bundle:true,platform:'node',
  target:'node20',format:'esm',charset:'utf8',outfile:join(out,'catalog.mjs')});
await build({absWorkingDir:dir,entryPoints:['extension.js'],bundle:true,platform:'node',
  target:'node20',format:'cjs',external:['vscode'],charset:'utf8',outfile:join(out,'extension.cjs'),
  plugins:[{name:'panel',setup(builder){
    builder.onLoad({filter:/panel\.html$/},()=>({
      contents:html.replace('// PANEL_SCRIPT',()=>script),loader:'text'
    }));
  }}]});
execFileSync(process.execPath,[join(dir,'node_modules/@vscode/vsce/vsce'),'package',
  '--no-dependencies','--out',join(root,'dist/Glassbox-Code.vsix')],
  // vsce sorts entries and fixes their times when SOURCE_DATE_EPOCH is set.
  {cwd:stage.path,windowsHide:true,stdio:'inherit',env:{...process.env,TZ:'UTC',SOURCE_DATE_EPOCH:'499162500'}});
// Local extension tests use the same generated files as the packaged editor.
await cp(out,join(dir,'out'),{recursive:true});
