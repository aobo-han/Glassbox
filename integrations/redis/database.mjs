import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const cached=path.resolve(here,'../../.workbench/engines/redis/valkey-9.2.2/Valkey-9.2.2-Windows-x64-cygwin/valkey-server.exe');
const run=promisify(execFile);
let installing;
async function executable() {
  for(const candidate of [process.env.GLASSBOX_REDIS_SERVER,cached].filter(Boolean)) {
    try {await fs.access(candidate);return candidate;}catch{}
  }
  for(const name of ['valkey-server','redis-server']) {
    try {await run(name,['--version'],{windowsHide:true});return name;}catch{}
  }
  if(process.platform==='win32' && process.arch==='x64') {
    if(!installing) installing=run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(here,'install.ps1')],{windowsHide:true,timeout:180000}).finally(()=>{installing=null;});
    await installing;
    await fs.access(cached);return cached;
  }
  throw Error('请安装本地 Valkey 或 Redis 服务端。');
}
async function freePort() {
  return await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
}
async function ping(port) {
  return await new Promise(resolve=>{
    const s=net.connect({host:'127.0.0.1',port});let data='';
    const finish=v=>{s.destroy();resolve(v);};
    s.setTimeout(500,()=>finish(false));s.once('error',()=>finish(false));
    s.once('connect',()=>s.write('*1\r\n$4\r\nPING\r\n'));
    s.on('data',b=>{data+=b;if(data.includes('\n'))finish(data.startsWith('+PONG'));});
  });
}
export async function provision() {
  const exe=await executable(), port=await freePort();
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'glassbox-redis-'));
  const child=spawn(exe,['--bind','127.0.0.1','--port',String(port),'--save','','--appendonly','no',
    '--dir',dir,'--protected-mode','yes','--daemonize','no'],{cwd:dir,windowsHide:true,stdio:'ignore'});
  let ended=false, error, closing;
  const exit=new Promise(resolve=>{child.once('exit',()=>{ended=true;resolve();});child.once('error',e=>{error=e;ended=true;resolve();});});
  function close() {
    if(!closing) closing=(async()=>{if(!ended)child.kill();await exit;await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});})();
    return closing;
  }
  try {
    const deadline=Date.now()+15000;
    while(Date.now()<deadline && !ended) {
      if(await ping(port) && !ended) return {port,close};
      await new Promise(r=>setTimeout(r,100));
    }
    throw error||Error('本地 Redis 运行时启动失败。');
  } catch(e) {await close();throw e;}
}
