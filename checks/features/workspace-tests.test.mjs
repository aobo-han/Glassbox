import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {readWorkspace} from '../../core/workspace.mjs';
import {runWorkspaceTests,workspaceTests} from '../../core/workspace-tests.mjs';

test('本机绑定：只读检查与版本不符不执行代码，不能从请求指定目录、测试或命令',async t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-branch-'));
  const file=join(tmp.path,'one.test.mjs');
  const code="import test from 'node:test';import fs from 'node:fs';fs.writeFileSync('ran','yes');test('ok',()=>{});";
  writeFileSync(file,code);
  const {version}=readWorkspace(tmp.path);
  const key='GLASSBOX_FEATURE_ROOT',previous=process.env[key];
  t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous});
  process.env[key]=tmp.path;
  const call=(action,extra={})=>workspaceTests(Readable.from([JSON.stringify({version,action,...extra})]),
    {},(status,result)=>({status,result}));
  assert.deepEqual((await call('inspect')).result.files,['one.test.mjs']);
  for(const extra of [{root:tmp.path},{files:['one.test.mjs']},{cmd:'npm test'}]){
    assert.equal((await call('run',extra)).status,400);
  }
  writeFileSync(file,code+'\n');
  assert.equal((await call('inspect')).result.matched,false);
  assert.equal((await call('run')).status,409);
  assert.equal(existsSync(join(tmp.path,'ran')),false);
});

test('逐文件实测：正确区分套件、失败、跳过和独立的 Worker 创建位置',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox test-'));
  const save=(file,source)=>writeFileSync(join(tmp.path,file),source);
  mkdirSync(join(tmp.path,'fixtures'));
  save('fixtures/sample.test.mjs',"import test from 'node:test';test('fixture',()=>{});");
  save('not-node.test.mjs',"// import test from 'node:test';\nthrow Error('never');");
  save('task.test.mjs',[
    "import {test,describe} from 'node:test';",
    "import {Worker} from 'node:worker_threads';",
    "describe('suite',()=>{",
    "  test('worker',()=>new Promise(resolve=>{",
    "    const worker=new Worker('1+1',{eval:true,execArgv:[]});",
    "    worker.once('exit',()=>resolve());",
    "  }));",
    "  test.skip('skip',()=>{});",
    "});"
  ].join('\n'));
  save('error.test.cjs',"const test=require('node:test');\ntest('fail',()=>{throw Error('expected')});");
  const {version}=readWorkspace(tmp.path);
  const run=await runWorkspaceTests(tmp.path,version);
  assert.deepEqual(run.files,['error.test.cjs','task.test.mjs']);
  assert.deepEqual(run.cases.map(r=>[r.line,r.status]),[[2,'fail'],[4,'pass'],[8,'skip']]);
  assert.equal(run.cases[0].error,'expected');
  const mains=run.lanes.filter(r=>!r.threadId),worker=run.lanes.find(r=>r.threadId>0);
  assert.equal(new Set(mains.map(l=>l.pid)).size,2);
  assert.deepEqual(worker.site,{file:'task.test.mjs',line:5});
  const main=mains.find(r=>r.pid===worker.pid);
  assert.ok(main.start<=worker.start&&worker.start<worker.end&&worker.end<=main.end&&main.end<=run.duration);
});

test('测试模块加载失败需要展示失败原因，中止后不使用残缺的报告',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-stop-'));
  const file=join(tmp.path,'entry.test.mjs');
  writeFileSync(file,"import test from 'node:test';\nthrow Error('missing fixture');");
  const run=await runWorkspaceTests(tmp.path,readWorkspace(tmp.path).version);
  assert.equal(run.cases[0].status,'fail');
  assert.match(run.cases[0].error,/初始化失败：missing fixture/);
  writeFileSync(file,"import test from 'node:test';\ntest('wait',()=>new Promise(r=>setTimeout(r,10000)));");
  const stop=AbortSignal.timeout(250);
  await assert.rejects(runWorkspaceTests(tmp.path,readWorkspace(tmp.path).version,stop),{name:'TimeoutError'});
});
