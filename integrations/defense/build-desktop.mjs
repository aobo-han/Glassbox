import {execFileSync} from 'node:child_process';
import {mkdtempDisposableSync} from 'node:fs';
import {copyFile,cp,mkdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {buildObserver} from './build-observer.mjs';
import './sync-plugins.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dist=join(root,'dist');
const [app,code,codex,harness]=await Promise.all(['package.json','plugins/vscode/package.json',
  'plugins/glassbox/.codex-plugin/plugin.json','plugins/harness/package.json']
  .map(async file=>JSON.parse(await readFile(join(root,file),'utf8'))));
if([code,codex,harness].some(p=>p.version!==app.version))throw Error('请统一四个入口与引擎的版本。');
await mkdir(dist,{recursive:true});
using stage=mkdtempDisposableSync(join(tmpdir(),'glassbox-desktop-'));
const market=join(stage.path,'market'),dsh=join(stage.path,'dsh');
const skill='plugins/glassbox/skills/glassbox';
async function include(file,dir,name=file){
  const dest=join(dir,name);
  await mkdir(dirname(dest),{recursive:true});
  await copyFile(join(root,file),dest);
}
// Project only the public entry points. Never package a previous local build.
for(const file of ['LICENSE','.agents/plugins/marketplace.json','plugins/glassbox/.codex-plugin/plugin.json',
  'plugins/glassbox/assets/mark.svg',skill+'/SKILL.md',skill+'/scripts/read.mjs',skill+'/scripts/explore.mjs'])
  await include(file,market);
await include('plugins/codex-install.html',market,'安装 Codex 插件.html');
for(const file of ['package.json','index.js','client.js','cordis.patch.yml','SKILL.md','README.md','scripts/explore.mjs'])
  await include('plugins/harness/'+file,dsh,file);
await include('LICENSE',dsh);
const out=join(market,skill,'scripts/out');
await buildObserver(out);
await build({absWorkingDir:root,entryPoints:['integrations/defense/explore.mjs'],bundle:true,platform:'node',
  target:'node24',format:'esm',charset:'utf8',outfile:join(out,'explore.mjs')});
for(const dir of [dsh,join(root,skill),join(root,'plugins/harness')]){
  await cp(out,join(dir,'scripts/out'),{recursive:true});
}
const [release]=JSON.parse(execFileSync(process.execPath,[process.env.npm_execpath,'pack','--json','--ignore-scripts',
  '--pack-destination',dist],{cwd:dsh,windowsHide:true,encoding:'utf8'}));
const zip=join(dist,'Glassbox-Codex.zip');
execFileSync(process.platform==='win32'?'python':'python3',['-c',`
import hashlib, sys, zipfile
from pathlib import Path
zip_path, tgz_path, manifest = map(Path, sys.argv[1:])
with zipfile.ZipFile(zip_path, 'w') as z:
    for path in sorted(Path('.').rglob('*')):
        if path.is_file():
            z.writestr(zipfile.ZipInfo(path.as_posix()), path.read_bytes(), zipfile.ZIP_DEFLATED)
manifest.write_bytes(''.join(
    hashlib.sha256(path.read_bytes()).hexdigest() + '  ' + path.name + '\\n'
    for path in (zip_path, tgz_path)
).encode('utf-8'))
`,zip,join(dist,release.filename),join(dist,'Glassbox-Desktop-'+app.version+'.sha256')],
{cwd:market,windowsHide:true});
console.log(zip,join(dist,release.filename));
