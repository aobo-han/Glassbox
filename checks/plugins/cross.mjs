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
  '<p id="status">未加入</p><script src="app.js"></script>');
writeFileSync(join(web,'app.js'),[
  "document.querySelector('#star').addEventListener('click',starArticle);",
  "function starArticle(){",
  "  localStorage.setItem('star','1');",
  "  document.querySelector('#status').textContent='已加入书签';",
  "}"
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
  console.log('PASS VSIX → Harness → Codex → CLI → VSIX · 页面点击实测、追问与恢复');
}finally{client.dispose()}

writeFileSync(join(cpp,'main.cpp'),[
  '#include <iostream>',
  'int main(){',
  '  int n; std::cin >> n;',
  '  std::cout << (n >= 60);',
  '  return 0;',
  '}'
].join('\n'));
assert.equal(codex(cpp,{action:'history'}).total,0);
const [{id}]=codex(cpp,{action:'features',query:'main'}).features;
const {plan,version,planId}=codex(cpp,{action:'plan',id});
assert.equal(plan.kind,'native');
const {result}=codex(cpp,{action:'verify',id,version,planId,confirmed:true,
  inputs:['59','60'],prediction:'change',save:true});
assert.match(result.text,/支持[\s\S]*输出 "0"[\s\S]*输出 "1"/);
const {record}=harness(cpp,{action:'load'});
assert.deepEqual(record.result,result);
assert.deepEqual(harness(cpp,{action:'ask',key:record.key,question:'两次输出是多少？'}).result,result);
console.log('PASS Codex → Harness · 编译 C++、双输入对照与项目隔离');
