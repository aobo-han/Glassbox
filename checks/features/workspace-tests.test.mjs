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

test('并发同名测试只关联各自通过后发出的、可在同版源码中定位的观察',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox observations-'));
  writeFileSync(join(tmp.path,'store.js'),'export const save = () => 1;\n   \n');
  writeFileSync(join(tmp.path,'storage.test.mjs'),[
    "import {test,describe} from 'node:test';",
    "const note=(t,label,file='store.js',line=1)=>t.diagnostic('glassbox: '+JSON.stringify({file,line,label}));",
    "describe('交错完成',{concurrency:true},()=>{",
    "  test('同名',async t=>{await new Promise(r=>setTimeout(r,30));note(t,'慢');note(t,'慢');note(t,'第二次');});",
    "  test('同名',t=>note(t,'快'));",
    "  test('未通过',t=>{note(t,'失败');throw Error('expected')});",
    "  test('已跳过',t=>{t.skip();note(t,'跳过')});",
    "  test('无效',t=>{",
    "    t.diagnostic('glassbox: {'); t.diagnostic('ordinary text');",
    "    console.log('glassbox: '+JSON.stringify({file:'store.js',line:1,label:'日志'}));",
    "    for(const path of ['../store.js','/store.js','missing.js','__proto__'])note(t,'越界',path);",
    "    for(const line of [0,2,999,'1',1.1])note(t,'越界','store.js',line);",
    "    for(const label of ['','x'.repeat(181),'a\\nb','\\x1b[2J'])note(t,label);",
    "  });",
    "  test('上限',t=>{for(let i=0;i<100;i++)note(t,'条目'+i)});",
    "});"
  ].join('\n'));
  const {cases}=await runWorkspaceTests(tmp.path,readWorkspace(tmp.path).version);
  assert.deepEqual(cases.map(c=>[c.file,c.line]),[4,5,6,7,8,15].map(n=>['storage.test.mjs',n]));
  const site=label=>({file:'store.js',line:1,label});
  assert.deepEqual(cases[0].observations,[site('慢'),site('第二次')]);
  assert.deepEqual(cases[1].observations,[site('快')]);
  for(const c of cases.slice(2,5))assert.equal('observations' in c,false);
  assert.equal(cases[5].observations.length,12);
});

test('执行期间改动源码时，不能沿用报告中的旧位置',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox changed-'));
  writeFileSync(join(tmp.path,'store.js'),'export const value = 1;');
  writeFileSync(join(tmp.path,'edit.test.mjs'),[
    "import test from 'node:test';import {writeFileSync} from 'node:fs';",
    "test('edit',t=>{",
    "  t.diagnostic('glassbox: '+JSON.stringify({file:'store.js',line:1,label:'写入'}));",
    "  writeFileSync('store.js','export const value = 2;');",
    "});"
  ].join('\n'));
  await assert.rejects(runWorkspaceTests(tmp.path,readWorkspace(tmp.path).version),/源码发生变化/);
});
