import test from 'node:test';
import assert from 'node:assert/strict';
import {exploreSelf,selfProject} from '../../core/self.mjs';

const {version}=selfProject();
const observe=optionId=>exploreSelf({action:'storage',optionId,version});
function evidence(t,{file,line},label){
  t.diagnostic('glassbox: '+JSON.stringify({file,line,label}));
}

// A successful put request isn't a commit. Compare the observed transaction
// completions with a new page's getAll, then check the actual restored focus.
function inspect(steps){
  const all=kind=>steps.filter(s=>s.kind===kind);
  const snapshots=all('snapshot'),writes=all('write');
  const [read]=all('read'),[restore]=all('restore');
  const [first,second,last,reopened]=all('state');
  assert.deepEqual(writes.map(s=>s.values.保存对象),snapshots.map(s=>s.values.保存对象));
  assert.equal(snapshots[0].values.保存步骤,first.values.所在步骤);
  if(snapshots[1])assert.equal(snapshots[1].values.保存步骤,second.values.所在步骤);
  assert.equal(read.values.读到几条,new Set(writes.map(s=>s.values.保存对象)).size);
  const original=snapshots[0].values.保存对象;
  const saved=snapshots.findLast(s=>s.values.保存对象===original).values.保存步骤;
  assert.equal(read.values.原记录保存步骤,saved);
  assert.equal(restore.values.打开的是,original);
  assert.equal(restore.values.操作中的步骤,saved);
  assert.equal(reopened.values.所在步骤,saved);
  assert.notEqual(last.values.所在步骤,saved);
  return {snapshots,writes,read,restore,last,second,saved};
}

test('保存探索：更新同一记录和只切换步骤，重开后的位置是否不同',async t=>{
  const trial=await observe('skip');
  assert.ok(trial.faithful);
  const update=inspect(trial.baseline),skip=inspect(trial.steps);
  assert.equal(update.writes.length,2);
  assert.equal(skip.writes.length,1);
  assert.equal(update.writes[0].values.保存对象,update.writes[1].values.保存对象);
  assert.equal(update.last.values.所在步骤,skip.last.values.所在步骤);
  assert.equal(update.second.values.所在步骤,skip.second.values.所在步骤);
  assert.equal(skip.saved,update.snapshots[0].values.保存步骤);
  assert.notEqual(update.saved,skip.saved);
  evidence(t,update.snapshots[1],'两次保存时复制的位置：第 '+skip.saved+' 步 → 第 '+update.saved+' 步。');
  evidence(t,update.writes[1],'同一编号提交 '+update.writes.length+' 次，重开读到 '+update.read.values.读到几条+' 条记录。');
  evidence(t,skip.last,'两组关闭前都停在第 '+skip.last.values.所在步骤+' 步，最后一次切换都没有保存。');
  evidence(t,skip.read,'重开读回原记录：更新后为第 '+update.saved+' 步，跳过第二次保存则仍为第 '+skip.saved+' 步。');
});

test('保存探索：改用另一编号保存，重开后原记录是否还在',async t=>{
  const trial=await observe('fork');
  assert.ok(trial.faithful);
  const update=inspect(trial.baseline),fork=inspect(trial.steps);
  assert.equal(fork.writes.length,update.writes.length);
  assert.notEqual(fork.writes[0].values.保存对象,fork.writes[1].values.保存对象);
  assert.equal(fork.read.values.读到几条,update.read.values.读到几条+1);
  assert.equal(fork.saved,update.snapshots[0].values.保存步骤);
  evidence(t,fork.read,'第二次改用另一编号，重开读到的记录数从 '+update.read.values.读到几条+' 变成 '+fork.read.values.读到几条+'。');
  evidence(t,fork.restore,'另存的是第 '+fork.snapshots[1].values.保存步骤+' 步；重开选择原记录，恢复到第 '+fork.saved+' 步。');
});
