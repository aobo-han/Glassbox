// Only the folder launcher runs npm. No npm scripts, .env or working tree writes.
import {readFileSync,readdirSync,writeFileSync,mkdirSync,existsSync,realpathSync,renameSync,mkdtempSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const base=fileURLToPath(new URL('../../.workbench/npm/',import.meta.url));
function stage(root){
  if(existsSync(join(root,'node_modules')))return root;
  const files=new Map(),hash=createHash('sha256');
  let size=0;
  function scan(current){
    for(const e of readdirSync(join(root,current),{withFileTypes:true})){
      if(e.isSymbolicLink()||e.name.startsWith('.')||/^(?:node_modules|coverage|dist|build|vendor|tests?|secrets?|credentials?)$/i.test(e.name))continue;
      const f=join(current,e.name);
      if(e.isDirectory()){scan(f);continue}
      if(!e.isFile()||!/\.(?:[cm]?[jt]sx?|vue|html|css|json|svg|png|webp|jpe?g|gif|woff2?|ttf|sql)$/i.test(f))continue;
      if(/(?:private[-_]?key|credentials?|secrets?)\.json$/i.test(f))continue;
      const data=readFileSync(join(root,f));
      size+=data.length;if(size>50000000||files.size>=3000)throw Error('自动准备依赖仅适用于 50 MB 以内的单个包。');
      files.set(f,data);
      hash.update(JSON.stringify([f,data.length])).update(data);
    }
  }
  scan('');
  if(!files.has('package.json'))throw Error('未找到本地 package.json。');
  const target=join(base,hash.digest('hex'));
  if(existsSync(join(target,'.ready')))return realpathSync(target);
  mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,'install-'));
  for(const [f,data] of files){
    mkdirSync(dirname(join(dir,f)),{recursive:true});
    writeFileSync(join(dir,f),data);
  }
  const npm=join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  if(!existsSync(npm))throw Error('未找到随 Node.js 安装的 npm。请预先安装项目依赖。');
  console.error('正在工作台缓存中准备 '+root+' 的依赖…');
  const cmd=files.has('package-lock.json')?['ci']:['install','--no-save','--package-lock=false'];
  execFileSync(process.execPath,[npm,...cmd,'--ignore-scripts','--no-fund','--no-audit','--prefer-offline','--include=dev'],
    {cwd:dir,windowsHide:true,stdio:['ignore','ignore','inherit'],timeout:300000});
  writeFileSync(join(dir,'.ready'),'');
  renameSync(dir,target);
  return realpathSync(target);
}
export function prepare(plan){
  for(const p of plan.profile.services){
    const path=stage(p.sourceRoot);
    if(path!==p.sourceRoot)p.runRoot=path;
  }
  return stage(plan.front);
}
