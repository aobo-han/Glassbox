import {build} from 'esbuild';
import {mkdtempDisposableSync} from 'node:fs';
import {copyFile,cp,mkdir,readFile} from 'node:fs/promises';
import {buildObserver} from './build-observer.mjs';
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
for(const file of ['package.json','README.md','icon.svg','.vscodeignore']){
  await copyFile(join(dir,file),join(stage.path,file));
}
await copyFile(join(root,'LICENSE'),join(stage.path,'LICENSE'));
await buildObserver(out,{journey:true});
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
