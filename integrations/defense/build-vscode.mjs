import {build} from 'esbuild';
import {copyFile,cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=join(root,'plugins/vscode');
const [html,script]=await Promise.all(['panel.html','panel.js'].map(f=>readFile(join(dir,f),'utf8')));
await mkdir(join(root,'dist'),{recursive:true});
await mkdir(join(dir,'out'),{recursive:true});
await copyFile(join(root,'LICENSE'),join(dir,'LICENSE'));
await copyFile(join(root,'studio/importer/acorn-LICENSE.txt'),join(dir,'out/acorn-LICENSE.txt'));
await copyFile(join(root,'core/workspace-reporter.mjs'),join(dir,'out/workspace-reporter.mjs'));
// Keep the browser driver intact (it locates its own support files at runtime).
await cp(join(root,'node_modules/playwright-core'),join(dir,'out/playwright-core'),{recursive:true});
await copyFile(join(root,'core/observe-asgi.py'),join(dir,'out/observe-asgi.py'));
for(const file of ['observe-node-compile.cjs','observe-node-hook.cjs','GlassboxAgent.java']){
  await copyFile(join(root,'core',file),join(dir,'out',file));
}
await build({absWorkingDir:root,entryPoints:['core/observe-worker.mjs','core/observe-journey.mjs'],bundle:true,platform:'node',
  target:'node24',format:'esm',charset:'utf8',outdir:'plugins/vscode/out',outExtension:{'.js':'.mjs'}});
const credits=await Promise.all(['@babel/parser','magic-string','@jridgewell/sourcemap-codec'].map(async pkg=>
  pkg+'\n'+await readFile(join(root,'node_modules',pkg,'LICENSE'),'utf8')));
await writeFile(join(dir,'out/observe-LICENSE.txt'),credits.join('\n'));
await build({absWorkingDir:dir,entryPoints:['catalog.mjs'],bundle:true,platform:'node',
  target:'node20',format:'esm',charset:'utf8',outfile:'out/catalog.mjs'});
await build({absWorkingDir:dir,entryPoints:['extension.js'],bundle:true,platform:'node',
  target:'node20',format:'cjs',external:['vscode'],charset:'utf8',outfile:'out/extension.cjs',
  plugins:[{name:'panel',setup(builder){
    builder.onLoad({filter:/panel\.html$/},()=>({
      contents:html.replace('// PANEL_SCRIPT',()=>script),loader:'text'
    }));
  }}]});
execFileSync(process.execPath,[join(dir,'node_modules/@vscode/vsce/vsce'),'package',
  '--no-dependencies','--out',join(root,'dist/Glassbox-Code.vsix')],
  {cwd:dir,windowsHide:true,stdio:'inherit'});
