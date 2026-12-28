import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';

const root=fileURLToPath(new URL('../../.workbench/engines/mongo/',import.meta.url));
const exe=path.join(root,'bin','mongod.exe');
const token=()=>randomBytes(12).toString('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let shared;
const children=new Set();
process.once('exit',()=>{for(const child of children) child.kill();});

async function portNumber(){
  const server=createServer();
  await new Promise((r,j)=>server.once('error',j).listen(0,'127.0.0.1',r));
  const port=server.address().port;
  await new Promise(r=>server.close(r));
  return port;
}
async function connect(url){
  const client=new MongoClient(url,{serverSelectionTimeoutMS:1200,connectTimeoutMS:1200});
  try {await client.connect();return client;} catch(e){await client.close().catch(()=>{});throw e;}
}
async function start(){
  if(process.platform!=='win32'||process.arch!=='x64') throw Error('Portable MongoDB runtime requires Windows x64');
  await fs.access(exe).catch(()=>{throw Error('Run integrations/mongo/install.ps1 to download MongoDB first');});
  const dir=path.join(root,'runs',token()), port=await portNumber();
  const user='admin_'+token(), password=token();
  const base='mongodb://127.0.0.1:'+port;
  const adminUrl='mongodb://'+user+':'+password+'@127.0.0.1:'+port+'/admin?authSource=admin';
  await fs.mkdir(dir,{recursive:true});
  const child=spawn(exe,['--dbpath',dir,'--bind_ip','127.0.0.1','--port',String(port),'--auth','--quiet'],{windowsHide:true,stdio:'ignore'});
  children.add(child);
  let ended=false, spawnError;
  const exit=new Promise(resolve=>{
    child.once('exit',()=>{ended=true;children.delete(child);resolve();});
    child.once('error',e=>{spawnError=e;ended=true;children.delete(child);resolve();});
  });
  async function cleanup(){
    if(!ended){child.kill();await Promise.race([exit,sleep(5000)]);}
    await fs.rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:250}).catch(()=>{});
  }
  try {
    let bootstrap,last;
    for(let i=0;i<60&&!ended;i++){
      try{bootstrap=await connect(base+'/admin');break;}catch(e){last=e;await sleep(250);}
    }
    if(!bootstrap) throw Error('MongoDB failed to start: '+(spawnError||last||'process exited'));
    try{await bootstrap.db('admin').command({createUser:user,pwd:password,roles:[{role:'root',db:'admin'}]});}
    finally{await bootstrap.close();}
    const admin=await connect(adminUrl);
    await admin.close();
    return {base,port,adminUrl,async stop(){
      try{
        const c=await connect(adminUrl);
        try{await c.db('admin').command({shutdown:1});}catch{}finally{await c.close();}
      }catch{}
      await Promise.race([exit,sleep(5000)]);
      await cleanup();
    }};
  }catch(e){await cleanup();throw e;}
}
async function acquire(){
  if(!shared){
    const entry={refs:0};
    entry.promise=start().catch(e=>{if(shared===entry)shared=undefined;throw e;});
    shared=entry;
  }
  const entry=shared;
  entry.refs++;
  try{return [entry,await entry.promise];}catch(e){entry.refs--;throw e;}
}
async function release(entry){
  if(--entry.refs===0&&shared===entry){
    shared=undefined;
    await (await entry.promise).stop();
  }
}

export async function provision(engine='mongodb'){
  if(engine!=='mongodb') throw Error('Unsupported MongoDB engine');
  const [entry,runtime]=await acquire();
  const database='gb'+token(), user='u_'+token(), password=token();
  const url='mongodb://'+user+':'+password+'@127.0.0.1:'+runtime.port+'/'+database+'?authSource='+database;
  let admin;
  try{
    admin=await connect(runtime.adminUrl);
    await admin.db(database).command({createUser:user,pwd:password,roles:[{role:'readWrite',db:database}]});
  }catch(e){await release(entry);throw e;}finally{await admin?.close();}
  let closing;
  return {engine,host:'127.0.0.1',port:runtime.port,user,password,database,url,
    async schema(){return {tables:[]};},
    async snapshot(){
      const c=await connect(url);
      try{
        const db=c.db(database), out={};
        const collections=await db.listCollections({}, {nameOnly:true}).toArray();
        for(const {name} of collections.slice(0,100)){
          if(!/^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(name)||name.startsWith('system.')) continue;
          out[name]=await db.collection(name).countDocuments({});
        }
        return out;
      }finally{await c.close();}
    },
    close(){
      if(!closing) closing=(async()=>{
        try{
          const c=await connect(runtime.adminUrl);
          try{await c.db(database).dropDatabase();await c.db(database).command({dropUser:user});}
          finally{await c.close();}
        }finally{await release(entry);}
      })();
      return closing;
    }
  };
}
