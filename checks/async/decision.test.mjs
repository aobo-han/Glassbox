import test from 'node:test';
import assert from 'node:assert/strict';
import {decide,resilience,runResilience} from '../../core/resilience.mjs';

const race={overlap:true,independent:1,statuses:[201,201,503,201,201]};
const msg={linked:true,published:1,lost:1,topic:'items',failed:0};
const samples={
  race:{baseline:{...race,race:2,retry:2,reused:0,writes:[1,1,1,1,1]},
    patched:{...race,race:1,retry:1,reused:2,writes:[0,1,1,0,1]}},
  event:{baseline:{...msg,redelivered:0,consumed:0,completed:0},
    patched:{...msg,redelivered:1,consumed:1,completed:1}},
  atomic:{baseline:{remaining:1,retryRows:2,secondary:'lines',stock:[[9,6,3]],restored:false},
    patched:{remaining:0,retryRows:1,secondary:'lines',stock:[[9,9,6]],restored:true,compensated:1,
      failure:['BEGIN','ROLLBACK'],success:['BEGIN','COMMIT']}}
};
for(const [kind,failures] of Object.entries({
  race:[{independent:0},{overlap:false},{reused:1},{writes:[1,0,1,1,0]},{statuses:[201,201,201,201,201]}],
  event:[{linked:false},{topic:'other'},{completed:0},{failed:1},{consumed:2},{redelivered:0}],
  atomic:[{retryRows:2},{failure:['BEGIN','COMMIT']},{success:[]},{compensated:0},{restored:false},
    {stock:[]},{stock:[[9,8,6]]},{stock:[[9,9,3]]}]
})){
  test(kind+': require both equivalent rounds and independent evidence of recovery',()=>{
    const good=samples[kind];
    assert.equal(decide(kind,[good,structuredClone(good)]).status,'verified');
    assert.equal(decide(kind,[good]).status,'inconclusive');
    for(const diff of failures){
      const bad={...good,patched:{...good.patched,...diff}};
      assert.equal(decide(kind,[good,bad]).status,'inconclusive');
      assert.equal(decide(kind,[bad,bad]).status,'inconclusive',JSON.stringify(diff));
    }
  });
}
test('no experiment can be supplied by client or run over a live replica',async()=>{
  const session={worker:{profile:{runtime:'mesh',services:[{runtime:'node'}]}},journal:[],copies:new Set()};
  assert.deepEqual(resilience(session),[]);
  await assert.rejects(runResilience(session,'race-1',{}),/不在当前会话/);
  session.copies.add({});
  await assert.rejects(runResilience(session,'race-1',{}),/正在进行/);
});
