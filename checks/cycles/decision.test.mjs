import test from 'node:test';
import assert from 'node:assert/strict';
import {judge,cycles,runCycle} from '../../core/cycles.mjs';

const plan={kind:'phase',table:'reservations',fault:'reservations'};
const state=label=>({reservations:{rows:1,states:{['status='+label]:1},links:{owner_id:1},counters:{}}});
function trials(){
  const arms=['00','10','01','11'].map(mask=>{
    const before=state(mask[0]==='1'?'pending':'active'),blocked=mask[1]==='1';
    const end={db:state('done')};
    return {mask,start:state('pending'),before,observed:blocked?{db:before}:end,
      steps:[{status:blocked?500:200,blocked},{status:200}],issues:[],
      recovery:blocked?{status:200,observed:end}:undefined};
  });
  return [{arms},structuredClone({arms})];
}
test('A failed transition must preserve its own starting state, not the other arm’s',()=>{
  const rounds=trials(),verdict=judge(plan,rounds);
  assert.equal(verdict.status,'consistent');
  assert.match(verdict.interaction,/存在交互/);
  for(const {arms} of rounds)arms[3].observed={db:state('active')};
  assert.equal(judge(plan,rounds).status,'anomaly');
});
test('Recovery must restore the relation even when HTTP and row counts match',()=>{
  const rounds=trials();
  for(const {arms} of rounds)arms[2].recovery.observed.db.reservations.links.owner_id=0;
  assert.equal(judge(plan,rounds).status,'anomaly');
});
test('Do not infer consistency from two failures without a trigger hit, or a missing arm',()=>{
  for(const mutate of [arms=>arms[2].steps[0].blocked=false,arms=>arms.pop(),
    arms=>arms[2].before=state('pending'),arms=>arms[3].recovery=undefined]){
    const rounds=trials();
    for(const {arms} of rounds)mutate(arms);
    assert.equal(judge(plan,rounds).status,'inconclusive');
  }
  const unequal=trials();unequal[1].arms[3].steps[0].status=409;
  assert.equal(judge(plan,unequal).status,'inconclusive');
});
test('No client-defined plan, no external runtime, no replay with gaps',async()=>{
  const s={copies:new Set(),worker:{profile:{runtime:'node'},db:{observe(){},withBlockedWrite(){}}},journal:[{seq:2}]};
  assert.deepEqual(cycles(s),[]);
  await assert.rejects(runCycle(s,'cycle-1-2-3-phase',{workerFor(){assert.fail('unexpected worker')}}),/过期/);
  s.worker.profile.runtime='spring';s.journal=[{seq:1}];
  assert.deepEqual(cycles(s),[]);
});
