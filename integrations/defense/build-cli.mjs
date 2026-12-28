import {execFileSync} from 'node:child_process';
import {mkdtempDisposableSync} from 'node:fs';
import {copyFile,mkdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dist=join(root,'dist');
const options={cwd:root,encoding:'utf8',windowsHide:true};
await mkdir(dist,{recursive:true});
// npm always includes README.*. Pack a clean projection of tracked CLI files
// so local notes, browser profiles and user projects cannot be auto-included.
using stage=mkdtempDisposableSync(join(tmpdir(),'glassbox-cli-'));
const manifest=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const listed=execFileSync('git',['ls-files','-z','--',...manifest.files,'LICENSE','package.json','README.md'],options);
for(const path of listed.split('\0').filter(Boolean)){
  const target=join(stage.path,path);
  await mkdir(dirname(target),{recursive:true});
  await copyFile(join(root,path),target);
}
const [release]=JSON.parse(execFileSync(process.execPath,[process.env.npm_execpath,'pack','--ignore-scripts',
  '--json','--pack-destination',dist],{...options,cwd:stage.path}));
console.log(join(dist,release.filename),release.entryCount+' files',release.size+' bytes');
