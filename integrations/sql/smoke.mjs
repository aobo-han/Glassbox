import {provision} from './database.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const dir=fileURLToPath(new URL('../../.workbench/engines/',import.meta.url));
await fs.mkdir(dir,{recursive:true});
const file=path.join(dir,'smoke-'+process.pid+'.sql');
await fs.writeFile(file,"CREATE TABLE tasks (id INTEGER PRIMARY KEY, status VARCHAR(32)); INSERT INTO tasks VALUES (1, 'done');");
try {
  for(const engine of ['postgresql','mysql']) {
    const dbs=[];
    try {
      const settled=await Promise.allSettled(Array.from({length:3},()=>provision(engine,[{table:'tasks',key:'id',field:'status',enum:['done']}])));
      for(const r of settled) if(r.status==='fulfilled') dbs.push(r.value);
      const failure=settled.find(r=>r.status==='rejected');
      if(failure) throw failure.reason;
      assert.equal(new Set(dbs.map(d=>d.database)).size,3);
      await Promise.all(dbs.map(d=>d.executeFile(file)));
      for(const d of dbs) assert.deepEqual(await d.snapshot(),{tasks:1,'tasks[1].status':'done'});
      console.log(engine+': 3 isolated databases, SQL execution and independent readback OK');
    } finally { await Promise.all(dbs.map(d=>d.close())); }
  }
} finally {await fs.rm(file,{force:true});}
