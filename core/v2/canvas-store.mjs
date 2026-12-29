import {lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {object,V2Error} from './errors.mjs';

export const canvasLimit=4*1024*1024;
const invalid=()=>new V2Error(400,'INVALID_CANVAS','请提供画布对象及有效的源码版本。');
const unsafe=()=>new V2Error(403,'UNSAFE_CANVAS_PATH','画布只能保存在工程内的普通文件中。');
const stat=path=>lstatSync(path,{throwIfNoEntry:false});

// A canvas is a client-owned document. Keep unknown layout fields intact and
// derive staleness on read, never silently rebase a previously pinned trace.
function withVersion(data,current){
  if(!object(data)||data.version!==undefined&&
    (typeof data.version!=='string'||!data.version||data.version.length>128))throw invalid();
  const version=data.version??current,stale=new Set();
  for(const key of ['nodes','positions','nodePositions','pinned','pins','pinnedNodes','pinnedNodeIds','expanded','notes']){
    const list=data[key];
    if(!Array.isArray(list)&&!object(list))continue;
    for(const [k,item] of Object.entries(list)){
      const id=item?.nodeId??(key!=='notes'?item?.id:undefined)??
        (!Array.isArray(list)?k:key!=='notes'&&typeof item==='string'?item:undefined);
      if(typeof id==='string'&&id&&(item?.version??version)!==current)stale.add(id);
    }
  }
  return {...data,version,staleNodeIds:[...stale]};
}

export function createCanvasStore(root){
  const base=realpathSync(root),dir=join(base,'.glassbox'),path=join(dir,'canvas.json');
  function check(id,write){
    if(id!=='default')throw new V2Error(400,'INVALID_CANVAS_ID','当前工程只支持 default 画布。');
    if(!stat(base)?.isDirectory()||realpathSync(base)!==base)throw unsafe();
    if(write&&!stat(dir)){
      try{mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
    }
    const folder=stat(dir);
    if(!folder)return;
    if(!folder.isDirectory()||realpathSync(dir)!==dir)throw unsafe();
    const file=stat(path);
    if(file&&(!file.isFile()||file.nlink!==1||realpathSync(path)!==path))throw unsafe();
    return file;
  }
  function read(version,id='default'){
    const file=check(id,false);
    if(!file)return {id,version,nodes:[],pinned:[],notes:[],staleNodeIds:[]};
    if(file.size>canvasLimit)throw new V2Error(413,'CANVAS_TOO_LARGE','画布超过 4 MB。');
    try{return withVersion(JSON.parse(readFileSync(path,'utf8')),version)}
    catch{throw new V2Error(422,'DAMAGED_CANVAS','画布格式损坏，请检查 .glassbox/canvas.json。')}
  }
  function write(data,version,id='default'){
    // Dragging a card sends only coordinates. Keep pins and annotations;
    // moving a card doesn't re-verify evidence from a previous version.
    if(object(data?.positions)&&Object.keys(data).every(key=>key==='version'||key==='positions')){
      const prior=read(version,id);
      const saved=prior.staleNodeIds.length?prior.version:data.version;
      data={...prior,...data,version:saved};
    }
    const result=withVersion(data,version);
    const stored={...result};
    delete stored.staleNodeIds;
    const text=JSON.stringify(stored);
    if(Buffer.byteLength(text)>canvasLimit)throw new V2Error(413,'CANVAS_TOO_LARGE','画布超过 4 MB。');
    check(id,true);
    const temp=join(dir,'canvas-'+randomUUID()+'.tmp');
    try{
      writeFileSync(temp,text,{flag:'wx',mode:0o600,flush:true});
      check(id,false);
      renameSync(temp,path);
    }finally{
      try{unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}
    }
    return result;
  }
  return {read,write};
}
