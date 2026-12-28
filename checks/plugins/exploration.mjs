// Prove that the packaged editor worker and CLI can exchange a checkpoint.
// Only run the tiny fixture created here, never files from the caller's cwd.
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {projectWorker} from '../../plugins/vscode/project-worker.js';

using tmp=mkdtempDisposableSync(join(tmpdir(),'Glassbox 跨入口 '));
const root=tmp.path;
process.env.GLASSBOX_EXPLORATIONS_DIR=join(root,'.progress');
writeFileSync(join(root,'main.js'),"document.querySelector('#save').addEventListener('click',()=>save());\nfunction save(){localStorage.setItem('value','1')}");
writeFileSync(join(root,'index.html'),'<button id="save">保存位置</button><button id="help">打开帮助</button>');
writeFileSync(join(root,'help.js'),"document.querySelector('#help').onclick=()=>alert('help')");
writeFileSync(join(root,'save.test.mjs'),"import test from 'node:test';import {appendFileSync} from 'node:fs';\ntest('保存',()=>appendFileSync('visits','1'));");
const client=projectWorker(fileURLToPath(new URL('../../plugins/vscode',import.meta.url)),root,[]);
const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
function terminal(input){
  return execFileSync(process.execPath,[cli,'explore'],{input:input+'\nq\n',encoding:'utf8',cwd:root,windowsHide:true,timeout:15000});
}
try{
  const main=await client.send({type:'catalog',query:'保存位置'});
  const {id}=main.entries[0];
  const detail=await client.send({type:'catalog',id});
  assert.equal(detail.feature.name,'保存位置');
  assert.equal(detail.plan.kind,'node');
  const question='写入哪里？';
  const {sites}=await client.send({type:'question',id,question});
  assert.equal(sites[0].file,'main.js');
  await assert.rejects(client.send({type:'locate',file:'../outside.js',line:1}),/位置/);
  const result=await client.send({type:'verify',id,prediction:'能通过'});
  assert.match(result.text,/1 通过/);
  assert.match(result.threads[0],/主线程/);
  const initial=await client.send({type:'save',id,question,result});
  const output=terminal('r\nw');
  assert.match(output,/已恢复本机记录[\s\S]*能通过/);
  const resume=await client.send({type:'resume'});
  assert.equal(resume.state.feature.id,id);
  assert.deepEqual(resume.state.result,result);
  const follow='这次通过了几项测试？';
  const answer=await client.send({type:'question',id,question:follow,result:resume.state.result});
  assert.equal(answer.kind,'observation');
  assert.match(answer.text,/1 通过/);
  const measured=terminal('r\n'+follow).split('本次实测 · '+follow)[1];
  assert.ok(measured?.includes(answer.text));
  assert.equal(readFileSync(join(root,'visits'),'utf8'),'1');
  const history=await client.send({type:'history'});
  assert.equal(history.length,2);
  assert.equal(history[1].key,initial.key);
  assert.deepEqual(history[0].relatedKeys,[initial.key]);
  const symptom='刚才的位置为什么重开后又变了？';
  const hints=await client.send({type:'question',question:symptom});
  assert.equal(hints.featureId,id);
  assert.ok(terminal(symptom).includes(hints.text));
  // A draft about another entry must not move the saved result to it.
  const other='打开帮助';
  const help=await client.send({type:'question',id,question:other});
  assert.ok(help.featureId&&help.featureId!==id);
  const draft=await client.send({type:'save',id,question:other,draft:true,result});
  assert.match(terminal('r'),/待查问题：打开帮助[\s\S]*位置：保存位置 · main\.js:1[\s\S]*能通过/);
  const unsent=await client.send({type:'resume',key:draft.key});
  assert.equal(unsent.state.answer,undefined);
  assert.equal(unsent.state.draft,other);
  assert.equal(unsent.state.feature.id,id);
  assert.doesNotMatch(terminal('r\n'+follow),/本次实测 · 这次通过/);
  await client.send({type:'forget',key:draft.key});
  await assert.rejects(client.send({type:'forget'}),/选择/);
  writeFileSync(join(root,'elsewhere.py'),'a = 3');
  const after=terminal('l\nl @2\nr 2\ne');
  assert.match(after,/探索记录 · 2 条[\s\S]*引用文件未变[\s\S]*历史结果/);
  assert.doesNotMatch(terminal('r\n'+follow),/本次实测 · 这次通过/);
  writeFileSync(join(root,'main.js'),"\n\ndocument.querySelector('#save').addEventListener('click',()=>save());\nfunction save(){localStorage.setItem('value','2')}");
  const changed=projectWorker(fileURLToPath(new URL('../../plugins/vscode',import.meta.url)),root,[]);
  try{
    const {state}=await changed.send({type:'resume',key:initial.key});
    assert.equal(state.feature.name,'保存位置');
    assert.equal(state.feature.groups[0].items[0].focus,3);
    assert.equal(state.position,undefined);
    assert.equal(state.result,undefined);
    assert.ok(state.review.previousText.includes('能通过'));
    assert.ok(state.review.changedFiles.includes('main.js'));
    const cancel=terminal('l\nr 2\nv\n我猜还会通过\n取消');
    assert.match(cancel,/需复验[\s\S]*旧版报告[\s\S]*未运行项目/);
    assert.equal(readFileSync(join(root,'visits'),'utf8'),'1');
    assert.match(terminal('r\nv\n只复验一次\n运行\nw'),/1 通过/);
    assert.equal(readFileSync(join(root,'visits'),'utf8'),'11');
    const latest=await changed.send({type:'resume'});
    assert.equal(latest.state.review,undefined);
    assert.ok(latest.state.result.text.includes('只复验一次'));
    assert.match(terminal('l\nd 2\n删除'),/已删除所选记录/);
    assert.deepEqual((await changed.send({type:'history'})).map(r=>r.key),[latest.state.recordKey,initial.key]);
    await changed.send({type:'forget',key:initial.key});
    assert.match(terminal('l'),/探索记录 · 1 条/);
    assert.match(terminal('d all\n取消\nl'),/探索记录 · 1 条/);
    await changed.send({type:'forget',all:true});
    assert.match(terminal('r'),/还没有保存/);
  }finally{changed.dispose()}
  console.log('PASS VS Code ↔ CLI · 现象提问、关联记录、改版判定、确认复验与逐条删除');
}finally{client.dispose()}
