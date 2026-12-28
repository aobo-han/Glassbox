import test from 'node:test';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import atomic from '../../integrations/node-stack/atomic.cjs';

function fixture(location=()=>({file:'order.js',line:12})) {
  const als=new AsyncLocalStorage(), events=[], calls=[];
  class Sequelize {
    async query(sql,options) {
      calls.push({sql,options,origin:als.getStore()?.sqlOrigin});
      if(sql==='INSERT FAIL')throw Error('write failed');
      return sql;
    }
    async transaction() {
      const tx={commit:async()=>calls.push({sql:'commit'}),rollback:async()=>calls.push({sql:'rollback'})};
      await this.query('START TRANSACTION',{transaction:tx});
      return tx;
    }
  }
  const api=atomic({als,step:(...args)=>events.push(args),location});
  api.install(Sequelize);
  return {als,events,calls,api,db:new Sequelize(),ctx:{atomic:{}}};
}

test('one transaction joins concurrent inserts and subsequent reads',async()=>{
  const {als,events,calls,api,db,ctx}=fixture();
  await als.run(ctx,async()=>{
    await Promise.all([db.query('INSERT A'),db.query('INSERT B')]);
    await db.query('SELECT A');
    await api.end(ctx,true);
  });
  const tx=calls.find(x=>x.sql==='START TRANSACTION').options.transaction;
  assert.equal(calls.filter(x=>x.sql==='START TRANSACTION').length,1);
  for(const call of calls.filter(x=>/^(INSERT|SELECT)/.test(x.sql)))assert.equal(call.options.transaction,tx);
  assert.equal(calls.at(-1).sql,'commit');
  assert.deepEqual(events.map(e=>e[4].操作),['BEGIN','COMMIT']);
});

test('concurrent SQL statements keep their own caller across the asynchronous BEGIN barrier',async()=>{
  let line=8;
  const {als,calls,api,db,ctx}=fixture(()=>({file:'order.js',line}));
  await als.run(ctx,async()=>{
    const first=db.query('INSERT A');
    line=27;
    const second=db.query('INSERT B');
    line=54;
    await Promise.all([first,second]);
    await api.end(ctx,true);
    assert.equal(als.getStore().sqlOrigin,undefined);
  });
  assert.deepEqual(calls.filter(c=>c.sql.startsWith('INSERT')).map(c=>[c.sql,c.origin?.line]),
    [['INSERT A',8],['INSERT B',27]]);
});

test('failed write rolls back even when response indicates success',async()=>{
  const {als,events,calls,api,db,ctx}=fixture();
  await als.run(ctx,async()=>{
    await db.query('INSERT A');
    await assert.rejects(db.query('INSERT FAIL'));
    await api.end(ctx,true);
  });
  assert.equal(calls.at(-1).sql,'rollback');
  assert.deepEqual(events.map(e=>e[4].操作),['BEGIN','ROLLBACK']);
});

test('explicit transactions and requests without atomic are untouched',async()=>{
  const {als,calls,api,db,ctx}=fixture(), explicit={};
  await db.query('INSERT outside');
  await als.run(ctx,async()=>{
    await db.query('INSERT explicit',{transaction:explicit});
    await api.end(ctx,false);
  });
  assert.equal(calls.length,2);
  assert.equal(calls[1].options.transaction,explicit);
});
