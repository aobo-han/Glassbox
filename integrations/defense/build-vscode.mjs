import {build} from 'esbuild';
import {copyFile,mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=join(root,'plugins/vscode');
const [html,script]=await Promise.all(['panel.html','panel.js'].map(f=>readFile(join(dir,f),'utf8')));
await mkdir(join(root,'dist'),{recursive:true});
await copyFile(join(root,'LICENSE'),join(dir,'LICENSE'));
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
