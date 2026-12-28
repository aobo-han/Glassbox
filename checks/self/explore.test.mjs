import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {selfProject,exploreSelf} from '../../core/self.mjs';
import {loginInfo,studio} from '../../core/studio.mjs';
import {convert,loginEvidence} from '../../studio/login.js';
import {decide} from '../../studio/records.js';
import {observeSource} from '../../core/observe-source.mjs';

const {version}=selfProject();
test('换观察项：独立采集能重现未插桩的登录实验，反转预测不改变实测',async()=>{
  const sample=loginInfo().sample;
  const run={...convert(sample),projectId:'manyu'};
  const choice=run.options.find(o=>o.id==='passcode/empty/sent');
  const from={id:run.id,optionId:choice.id,expected:'same'};
  const req=Object.assign(Readable.from([JSON.stringify({...from,saved:loginEvidence(run)})]),{url:'/api/studio/contrast'});
  const result=await studio(req,{},(status,r)=>{assert.equal(status,200);return r});
  const input={action:'prediction',version,from};
  const trace=await exploreSelf(input);
  assert.deepEqual(trace.replay,{before:result.before,after:result.after,faithful:result.faithful,
    verdict:decide(choice,from.expected,result)});
  const changed=await exploreSelf({...input,optionId:'reverse-result'});
  assert.equal(changed.before,changed.after);
  assert.equal(changed.after,result.after);
  assert.notEqual(changed.rows[0].before,changed.rows[0].after);
  assert.doesNotMatch(JSON.stringify(trace),/linxia|trial-only|trial-other|manyu_research=/);
});

test('只取源码不会把未调取的步骤说成已查证',async()=>{
  const r=await exploreSelf({version,action:'inquiry',optionId:'code-only'});
  assert.deepEqual([r.before,r.after],[1,0]);
  assert.equal(r.steps.some(s=>s.kind==='trace.event'),false);
  assert.deepEqual(r.steps.find(s=>s.kind==='source.item'),r.baseline.find(s=>s.kind==='source.item'));
});

test('版本不符、过期记录或错误条件均拒绝，不回退到示例',async()=>{
  const input={version,action:'prediction'};
  await assert.rejects(exploreSelf({...input,version:'old'}),/版本/);
  await assert.rejects(exploreSelf({...input,optionId:'empty'}),/条件/);
  await assert.rejects(exploreSelf({...input,from:{id:crypto.randomUUID(),expected:'same',optionId:'a'}}),/过期/);
  assert.throws(()=>observeSource('file.js','function a(){return 1}',new Set(['a:removed'])),/观察位置/);
});
