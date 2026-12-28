import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {provision} from './database.mjs';
import {launch} from '../node-stack/launch.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const modules=path.join(root,'.workbench/mesh-notes/api-gateway/node_modules');
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'glassbox-redis-check-'));
const stores=[], services=[];
try {
  await fs.symlink(modules,path.join(tmp,'node_modules'),'junction');
  await fs.writeFile(path.join(tmp,'package.json'),'{"type":"module"}');
  await fs.writeFile(path.join(tmp,'server.mjs'),`import express from 'express';
import {createClient} from 'redis';
const client=createClient({url:'redis://redis:6379'});await client.connect();
const app=express();
app.get('/value',async(req,res)=>{if(req.query.v)await client.set('key',req.query.v);res.json(await client.get('key'));});
app.listen(3000);`);
  for(let i=0;i<2;i++) stores.push(await provision());
  assert.notEqual(stores[0].port,stores[1].port);
  for(const [i,store] of stores.entries()) {
    const service=await launch({sourceRoot:tmp,entry:'server.mjs',files:['server.mjs'],mesh:{name:'redis-'+i,redisPort:store.port,peers:[]}},
      {engine:'none',control:'test-control'},()=>{});
    services.push(service);
  }
  async function get(service,query='') {
    const r=await fetch('http://127.0.0.1:'+service.port+'/value'+query,{headers:{'x-glassbox-request':'check','x-glassbox-control':'test-control'}});
    assert.equal(r.status,200);return r.json();
  }
  assert.equal(await get(services[0],'?v=first'),'first');
  assert.equal(await get(services[1]),null);
  assert.equal(await get(services[1],'?v=second'),'second');
  assert.equal(await get(services[0]),'first');
  console.log('Redis: two independent Valkey instances and Compose hostname redirect verified.');
} finally {
  await Promise.all(services.map(s=>s.close()));
  await Promise.all(stores.map(s=>s.close()));
  await fs.rm(tmp,{recursive:true,force:true});
}
