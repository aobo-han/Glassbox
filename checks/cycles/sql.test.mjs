import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from '../../integrations/sql/node_modules/pg/lib/index.js';
import mysql from '../../integrations/sql/node_modules/mysql2/promise.js';
import {provision} from '../../integrations/sql/database.mjs';

for(const engine of ['mysql','postgresql']){
  test(engine+' write probe and read observation', {skip:process.platform!=='win32'}, async()=>{
    const db=await provision(engine);
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'glassbox-sql-'));
    const connect=async()=>engine==='mysql'?mysql.createConnection(db.url): (async()=>{
      const c=new pg.Client({connectionString:db.url}); await c.connect(); return c;
    })();
    const q=async(c,s)=>{const r=await c.query(s);return engine==='mysql'?r[0]:r.rows;};
    try{
      const file=path.join(dir,'seed.sql');
      await fs.writeFile(file,"CREATE TABLE products (id INT PRIMARY KEY, stock INT NOT NULL);\n");
      await db.executeFile(file);
      // Explicit table-level foreign keys are portable across both engines.
      await fs.writeFile(file,"CREATE TABLE orders (id INT PRIMARY KEY, product_id INT, status VARCHAR(20), FOREIGN KEY (product_id) REFERENCES products(id));\n");
      await db.executeFile(file);
      const seed=await connect();
      try{
        await q(seed,'INSERT INTO products VALUES (1, 10)');
        await q(seed,"INSERT INTO orders VALUES (1, 1, 'pending')");
      }finally{await seed.end();}
      const before=await db.observe(['products','orders']);
      assert.equal(before.products.counters.stock,10);
      assert.equal(before.orders.states['status=pending'],1);
      assert.equal(before.orders.links.product_id,1);
      const result=await db.withBlockedWrite('orders','INSERT',async()=>{
        const c=await connect();
        try{
          await q(c,'BEGIN');
          await q(c,'UPDATE products SET stock=9 WHERE id=1');
          await assert.rejects(q(c,"INSERT INTO orders VALUES (2, 1, 'paid')"),/glassbox blocked write/);
          await q(c,'ROLLBACK');
          return 'rolled back';
        }finally{await c.end();}
      });
      assert.deepEqual(result,{value:'rolled back',hit:true});
      assert.deepEqual(await db.observe(['products','orders']),before);
      const miss=await db.withBlockedWrite('orders','UPDATE',async()=>42);
      assert.deepEqual(miss,{value:42,hit:false});
      await assert.rejects(db.withBlockedWrite('orders; DROP TABLE orders','INSERT',async()=>{}));
      await assert.rejects(db.withBlockedWrite('orders','DELETE',async()=>{}));
      await assert.rejects(db.withBlockedWrite('orders','INSERT',async()=>{throw Error('callback failure');}),/callback failure/);
      const after=await connect();
      try{await q(after,"INSERT INTO orders VALUES (2, 1, 'paid')");}finally{await after.end();}
      assert.equal((await db.observe(['orders'])).orders.rows,2);
    }finally{await db.close();await fs.rm(dir,{recursive:true,force:true});}
  });
}
