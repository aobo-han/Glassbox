import {execFileSync} from 'node:child_process';
import {copyFile,mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import './sync-plugins.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dist=join(root,'dist');
await mkdir(dist,{recursive:true});
// Desktop integrations keep their existing version when only the editor and CLI change.
const [app,code]=await Promise.all(['.','plugins/vscode']
  .map(async dir=>JSON.parse(await readFile(join(root,dir,'package.json'),'utf8'))));
if(code.version!==app.version)throw Error('Editor version must match package.json');
await import('./build-vscode.mjs');

// List hidden marketplace paths explicitly. Ship no other workspace files.
const files=['LICENSE','.agents/plugins/marketplace.json','plugins/glassbox/.codex-plugin/plugin.json',
  'plugins/glassbox/assets/mark.svg','plugins/glassbox/skills/glassbox/SKILL.md',
  'plugins/glassbox/skills/glassbox/scripts/read.mjs'];
const zip=join(dist,'Glassbox-Codex.zip');
execFileSync(process.platform==='win32'?'python':'python3',['-c',`
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    z.write('plugins/codex-install.html', '安装 Codex 插件.html')
    for name in sys.argv[2:]:
        z.write(name, name)
`,zip,...files],{cwd:root,windowsHide:true});
console.log(zip);
await copyFile(join(root,'LICENSE'),join(root,'plugins/harness/LICENSE'));
execFileSync(process.execPath,[process.env.npm_execpath,'pack','./plugins/harness','--ignore-scripts','--pack-destination',dist],
  {cwd:root,windowsHide:true,stdio:'inherit'});
