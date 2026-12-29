import {lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {object} from './errors.mjs';

const stat=path=>lstatSync(path,{throwIfNoEntry:false});
const cacheLimit=2*1024*1024;

function safeCachePath(root,create){
  const base=realpathSync(root);
  if(!stat(base)?.isDirectory()||realpathSync(base)!==base)return null;
  const dir=join(base,'.glassbox');
  if(create&&!stat(dir)){
    try{mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')return null}
  }
  const folder=stat(dir);
  if(!folder||!folder.isDirectory()||realpathSync(dir)!==dir)return null;
  const file=join(dir,'cache.json');
  const entry=stat(file);
  if(entry&&(!entry.isFile()||entry.nlink!==1||realpathSync(file)!==file))return null;
  return {dir,file};
}

export function readWorkspaceCache(root){
  try{
    const paths=safeCachePath(root,false);
    if(!paths||!stat(paths.file))return null;
    if(stat(paths.file).size>cacheLimit)return null;
    const data=JSON.parse(readFileSync(paths.file,'utf8'));
    if(!object(data)||typeof data.version!=='string'||!Array.isArray(data.features))return null;
    return data;
  }catch{return null}
}

export function writeWorkspaceCache(root,snapshot){
  try{
    if(!object(snapshot)||typeof snapshot.version!=='string')return false;
    const paths=safeCachePath(root,true);
    if(!paths)return false;
    const payload=JSON.stringify({
      rootName:snapshot.rootName,
      version:snapshot.version,
      branch:snapshot.branch,
      dirtyFiles:snapshot.dirtyFiles||[],
      features:snapshot.features||[],
      cachedAt:Date.now()
    });
    if(Buffer.byteLength(payload)>cacheLimit)return false;
    const temp=join(paths.dir,'cache-'+randomUUID()+'.tmp');
    try{
      writeFileSync(temp,payload,{flag:'wx',mode:0o600,flush:true});
      if(!safeCachePath(root,false))return false;
      renameSync(temp,paths.file);
      return true;
    }finally{
      try{unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}
    }
  }catch{return false}
}
