import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {featureTests,poolProject} from '../../core/feature-tests.mjs';

async function run(payload){
  const req=Readable.from([JSON.stringify(payload)]);
  const res=new EventEmitter();
  let reply;
  await featureTests(req,res,(status,data)=>{reply={status,data}});
  return reply;
}

test('only a built-in test id can be submitted',async()=>{
  for(const input of [{project:'other'},{project:'pool',script:'other.py'},null,{}])
    assert.equal((await run(input)).status,400);
  assert.equal((await run({project:'a'.repeat(200)})).status,413);
});

test('Chromium: identical displayed pages can be a write, a same-value write, or just a read',async()=>{
  const {status,data}=await run({project:'reading'});
  assert.equal(status,200,data.error);
  assert.equal(data.cases.length,9);
  for(const record of data.cases)assert.ok(record.ok,JSON.stringify(record));
  const submit=data.cases.filter(r=>r.featureId==='reading:submit');
  assert.deepEqual(submit.map(r=>[r.before,r.increment,r.total,r.writeValues]),[
    [null,24,24,['24']],[24,180,192,['192']],[192,1,192,['192']]
  ]);
  const switched=data.cases.filter(r=>r.featureId==='reading:change');
  assert.deepEqual(switched.map(r=>[r.bookId,r.readValues,r.writes]),[
    ['letter',[null],0],['tide',['24'],0],['tide',['192'],0]
  ]);
  const restored=data.cases.filter(r=>r.featureId==='reading:load');
  assert.deepEqual(restored.map(r=>[r.readValues,r.writes]),[[[null],0],[['24'],0],[['192'],0]]);
  assert.equal(restored.at(-1).text,submit.at(-1).text);
});

test('Python: one worker queues a search; a lock prevents early access even with three workers',async()=>{
  const {status,data}=await run({project:'pool'});
  assert.equal(status,200,data.error);
  assert.equal(data.version,poolProject().version);
  assert.deepEqual(data.cases.map(r=>[r.workers,r.overlap,r.locked]),[
    [1,false,false],[1,true,false],[2,true,false],[2,true,true],[3,true,true]
  ]);
  const [,queued,,,locked]=data.cases;
  assert.deepEqual(queued.order,['submit','release','start','access']);
  assert.ok(queued.queue>0);
  assert.ok(locked.order.indexOf('access')>locked.order.indexOf('release'));
  assert.ok(data.cases.every(r=>r.ok));
});
