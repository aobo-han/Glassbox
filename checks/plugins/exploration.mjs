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
writeFileSync(join(root,'index.html'),'<button id="save">保存位置</button>');
writeFileSync(join(root,'save.test.mjs'),"import test from 'node:test';import {appendFileSync} from 'node:fs';\ntest('保存',()=>appendFileSync('visits','1'));");
const client=projectWorker(fileURLToPath(new URL('../../plugins/vscode',import.meta.url)),root,[]);
const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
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
  await client.send({type:'save',id,question,result});
  const output=execFileSync(process.execPath,[cli,'explore'],{
    input:'r\nw\nq\n',encoding:'utf8',cwd:root,windowsHide:true,timeout:10000
  });
  assert.match(output,/已恢复本机记录[\s\S]*能通过/);
  const resume=await client.send({type:'resume'});
  assert.equal(resume.state.feature.id,id);
  assert.deepEqual(resume.state.result,result);
  assert.equal(readFileSync(join(root,'visits'),'utf8'),'1');
  console.log('PASS 项目目录与实测 · VS Code → CLI → VS Code 续查未重复执行');
}finally{client.dispose()}
