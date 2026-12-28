import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectWorker} from '../../plugins/vscode/project-worker.js';
import {dist,install} from './install.mjs';
import {unzip} from './unzip.mjs';

using tmp=mkdtempDisposableSync(join(tmpdir(),'Glassbox 四端 '));
const {codex,harness,cli}=install(tmp.path,{cross:true});
const editor=join(tmp.path,'vsix');
unzip(join(dist,'Glassbox-Code.vsix'),editor);
const web=join(tmp.path,'网页'),cpp=join(tmp.path,'成绩');
mkdirSync(web);
mkdirSync(cpp);
writeFileSync(join(web,'index.html'),'<meta charset="utf-8"><button id="star">收藏文章</button>'+
  '<button id="theme">切换配色</button><p id="status">未加入</p><script src="app.js"></script><script src="startup.js"></script>');
writeFileSync(join(web,'startup.js'),"if(localStorage.getItem('star'))document.querySelector('#status').textContent='已加入书签';");
writeFileSync(join(web,'app.js'),[
  "document.querySelector('#star').addEventListener('click',starArticle);",
  "function starArticle(){",
  "  localStorage.setItem('star','1');",
  "  document.querySelector('#status').textContent='已加入书签';",
  "}",
  "document.querySelector('#theme').onclick=()=>localStorage.setItem('theme','dark');"
].join('\n'));
const question='我的书签怎么刷新就没了？';
const client=projectWorker(join(editor,'extension'),web,[]);
try{
  const answer=await client.send({type:'question',question});
  const id=answer.featureId;
  assert.ok(id);
  // The editor worker can send an undefined column; JSON omits that field.
  assert.deepEqual(codex(web,{action:'ask',question}).answer,JSON.parse(JSON.stringify(answer)));
  const initial=await client.send({type:'save',id,question});
  assert.equal(harness(web,{action:'load',key:initial.key}).record.id,id);
  const {plan,version,planId}=harness(web,{action:'plan',id});
  assert.equal(plan.kind,'browser');
  const [trial]=plan.experiments;
  assert.equal(trial.key,'star');
  assert.equal(trial.line,3);
  const experiment=trial.id;
  const prepared=codex(web,{action:'plan',id,experiment});
  assert.notEqual(prepared.planId,planId);
  const request={action:'verify',id,version,experiment,confirmed:true,prediction:'移除后应该回到未加入'};
  harness(web,{...request,planId},/确认/);
  const compared=harness(web,{...request,planId:prepared.planId,save:true,question});
  assert.equal(compared.result.experiment.verdict,'different');
  assert.equal(compared.result.experiment.id,experiment);
  const restored=await client.send({type:'resume',key:compared.record.key});
  assert.deepEqual(restored.state.result.experiment,compared.result.experiment);
  const ask={action:'ask',key:compared.record.key,question:'刷新对照结果有什么不同？'};
  assert.match(codex(web,ask).answer.text,/保留[\s\S]*移除/);
  const switched=codex(web,{...ask,question:'切换配色在哪里？'});
  assert.ok(switched.answer.featureId&&switched.answer.featureId!==id);
  assert.equal(switched.result,undefined);
  console.log('PASS Codex 选键 → Harness 对照 → VSIX 回看 → Codex 追问与换题隔离');
  const {result,record}=harness(web,{action:'verify',id,version,planId,confirmed:true,
    prediction:'点击会加入书签',question,save:true});
  assert.match(result.text,/已加入书签/);
  assert.ok(result.sites.some(s=>s.file==='app.js'&&s.line===4));
  const reply=codex(web,{action:'ask',key:record.key,question:'这次点击实际执行了哪里？'});
  assert.match(reply.answer.text,/实际记录/);
  assert.ok(reply.answer.sites.some(s=>s.file==='app.js'&&s.line===4));
  const terminal=execFileSync(process.execPath,[cli,'explore'],{
    cwd:web,input:'r\nw\nq\n',encoding:'utf8',windowsHide:true,timeout:20000
  });
  assert.match(terminal,/已恢复本机记录[\s\S]*已加入书签/);
  const {state}=await client.send({type:'resume'});
  assert.notEqual(state.recordKey,record.key);
  assert.deepEqual(state.result,result);
  writeFileSync(join(web,'startup.js'),'// 启动时不再读取收藏');
  const outdated=codex(web,{action:'load',key:compared.record.key}).record;
  assert.ok(outdated.stale&&outdated.changedFiles.includes('startup.js'));
  assert.equal(outdated.result,undefined);
  console.log('PASS VSIX → Harness → Codex → CLI → VSIX · 页面点击实测、追问与恢复');
}finally{client.dispose()}

writeFileSync(join(cpp,'main.cpp'),[
  '#include <iostream>',
  'int main(){',
  '  int n; std::cin >> n;',
  '  if(n >= 60) std::cout << 1; else std::cout << 0;',
  '  return 0;',
  '}'
].join('\n'));
assert.equal(codex(cpp,{action:'history'}).total,0);
const [{id}]=codex(cpp,{action:'features',query:'main'}).features;
const {plan,version,planId}=codex(cpp,{action:'plan',id});
assert.equal(plan.kind,'native');
const [{inputs}]=plan.experiments;
assert.deepEqual(inputs,['59','60']);
const {result}=codex(cpp,{action:'verify',id,version,planId,confirmed:true,
  inputs,prediction:'change',save:true});
assert.match(result.text,/支持[\s\S]*输出 "0"[\s\S]*输出 "1"/);
const {record}=harness(cpp,{action:'load'});
assert.deepEqual(record.result,result);
const follow=harness(cpp,{action:'ask',key:record.key,question:'两次输出是多少？'});
assert.deepEqual(follow.result,result);
assert.equal(follow.answer.kind,'observation');
assert.match(follow.answer.text,/输出 "0"[\s\S]*输出 "1"/);
console.log('PASS Codex → Harness · 编译 C++、双输入对照与项目隔离');
