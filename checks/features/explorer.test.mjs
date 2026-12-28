import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createExplorer} from '../../core/explorer.mjs';
import {verificationPlan,verifyProject} from '../../core/explore-actions.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

const open=dir=>createExplorer(readWorkspace(dir));
const grade='inline int grade(int score){\n  if (score >= 60) return 1;\n  return 0;\n}';

test('从实际拾页目录定位提交、存储、共用入口和模块，不依赖示例专用标记',()=>{
  const ex=open(fileURLToPath(new URL('../../studio/reading',import.meta.url)));
  const submit=ex.search('submit').find(f=>f.entry.includes('submit'));
  assert.equal(ex.at('main.js',30).id,submit.id);
  const storage=ex.answer('进度存到哪里？',submit.id);
  const save=storage.sites.find(s=>s.label.startsWith('save('));
  assert.equal(save.file,'lib/storage.js');
  assert.match(ex.source(save.file,save.line),/localStorage\.setItem/);
  const shared=ex.answer('谁也用到了这个功能？',submit.id).sites;
  assert.deepEqual(shared.map(s=>s.line).sort(),[29,34]);
  for(const s of shared)assert.match(ex.source(s.file,s.line,0),/update\(0\)/);
  const call=ex.structure(submit.id).find(s=>s.target?.file===save.file&&s.target.line===save.line);
  assert.match(ex.source(call.file,call.line,0),/save\(/);
  const edge=ex.structure().find(e=>e.from==='./'&&e.to==='lib/');
  assert.match(ex.source(edge.file,edge.line,0),/import .* from '.\/lib\//);
  assert.equal(verificationPlan(ex).kind,'none');
});

test('从按钮文字还原跨文件调用链，区分同名函数、存储读写和共用的提示',()=>{
  const ex=createExplorer({sources:{
    'index.html':'<button id="star">收藏章节</button><button id="clear">清空收藏</button>',
    'app.js':[
      'import {write,clear} from "./db.js";',
      "function hint(){} function set(){}",
      "function mark(){hint();write()}",
      "document.querySelector('#star').onclick=()=>mark();",
      "document.querySelector('#clear').onclick=()=>{set();hint();clear()};",
      "import {read} from './db.js';",
      "read();",
      "queueMicrotask(()=>read());"
    ].join('\n'),
    'db.js':[
      'function set(run){',
      '  const db=indexedDB.open("reader");',
      '  return run(db.result.transaction("stars").objectStore("stars"));',
      '}',
      'export function write(){return set(s=>s.put(1))}',
      'export function read(){return set(s=>s.getAll())}',
      'export function clear(){return set(s=>s.clear())}'
    ].join('\n')
  }});
  const {text,sites,featureId}=ex.answer('我点击收藏章节之后，数据保存在哪里？');
  assert.match(text,/IndexedDB.*reader.*stars/);
  assert.equal(sites[0].file,'db.js');
  assert.match(ex.answer('这是怎么实现的？',featureId).text,/click → mark\(\) → write\(\) → set\(run\)/);
  assert.deepEqual(ex.answer('谁调用它？',featureId,sites[0]).sites.map(s=>s.line),[5,6,7]);
  assert.equal(ex.structure(featureId,sites[0]).filter(s=>s.target).length,1);
  const reader=ex.answer('重开后从哪里读回来？',featureId).sites[0];
  assert.equal(reader.line,6);
  assert.deepEqual(ex.answer('谁调用它？',featureId,reader).sites.map(s=>s.label),['模块顶层 → read()','回调 → read()']);
});

test('跨文件询问调用者、分支和返回值，同一行的不同函数可按列区分',()=>{
  const code='int other(){return 42;} int handle(){return grade(59);}';
  const ex=createExplorer({sources:{'grade.hpp':grade,'helper.cpp':code,'main.cpp':'int main(){return handle();}'}});
  const f=ex.at('grade.hpp',2);
  assert.equal(f.name,'grade');
  assert.equal(ex.at('helper.cpp',1,code.indexOf('other')).name,'other');
  assert.equal(ex.at('helper.cpp',1,code.indexOf('handle')).name,'handle');
  const callers=ex.answer('谁调用它？',f.id).sites;
  assert.equal(callers.length,1);
  assert.match(callers[0].label,/handle.*grade/);
  const caller=ex.at(callers[0].file,callers[0].line,callers[0].column);
  assert.equal(caller.name,'handle');
  const link=ex.structure(caller.id).find(e=>e.from==='handle'&&e.to==='grade()');
  assert.equal(ex.at(link.file,link.line,link.column).id,caller.id);
  const branch=ex.answer('这里有哪些判断？',f.id).sites;
  assert.equal(branch[0].line,2);
  assert.match(branch[0].label,/60.*59/);
  assert.deepEqual(ex.answer('返回值是什么？',f.id).sites.map(s=>s.line),[2,3]);
  assert.doesNotMatch(JSON.stringify(ex.answer('返回值是什么？',caller.id)),/42/);
  assert.throws(()=>ex.source('../outside.cpp',1),/不在当前工程/);
  assert.throws(()=>ex.source('grade.hpp',0),/行号/);
});

test('同名函数的位置问题给出所有候选，不替用户选择第一个实现',()=>{
  const ex=createExplorer({sources:{
    'first.c':'static int check(){return 1;}',
    'second.c':'static int check(){return 2;}'
  }});
  const answer=ex.answer('check在哪里？');
  assert.deepEqual(answer.sites.map(s=>s.file).sort(),['first.c','second.c']);
});

test('实测位置关联到当前功能；保留无关失败，并区分名称匹配与实际观察',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-verify-'));
  writeFileSync(join(tmp.path,'index.html'),'<button id="add">添加书签</button><button id="del">删除书签</button>');
  writeFileSync(join(tmp.path,'main.js'),[
    "document.querySelector('#add').onclick=()=>add();",
    "document.querySelector('#del').onclick=()=>del();",
    "function add(){localStorage.setItem('bookmark','1')}",
    "function del(){localStorage.removeItem('bookmark')}"
  ].join('\n'));
  writeFileSync(join(tmp.path,'book.test.mjs'),[
    "import test from 'node:test';",
    "test('删除书签',()=>{});",
    "test('读数',t=>t.diagnostic('glassbox: '+JSON.stringify({file:'main.js',line:3,label:'写入一条'})));",
    "test('另一处失败',()=>{throw Error('unrelated')});"
  ].join('\n'));
  writeFileSync(join(tmp.path,'other.test.mjs'),[
    "import test from 'node:test';import {writeFileSync} from 'node:fs';",
    "// test('删除书签',()=>{})",
    "test('其他功能',()=>writeFileSync('other-ran','yes'));"
  ].join('\n'));
  const ex=open(tmp.path);
  const run=name=>verifyProject(tmp.path,ex,{id:ex.search(name)[0].id,prediction:'一条'});
  const id=ex.search('删除书签')[0].id;
  assert.deepEqual(verificationPlan(ex,id).files,['book.test.mjs']);
  const removed=await run('删除书签');
  assert.match(removed.text,/未提供具体行为/);
  assert.match(removed.text,/相关文件实测（1\/2）/);
  assert.doesNotMatch(JSON.stringify(removed.sites),/写入一条/);
  assert.equal(existsSync(join(tmp.path,'other-ran')),false);
  const all=await verifyProject(tmp.path,ex,{id,all:true,prediction:'全部'});
  assert.match(all.text,/项目测试实测：3 通过，1 失败/);
  assert.ok(existsSync(join(tmp.path,'other-ran')));
  const added=await run('添加书签');
  assert.match(added.sites[0].label,/实测.*写入一条/);
  assert.ok(added.sites.some(s=>s.label.includes('另一处失败')));
  assert.match(added.others[0].label,/删除书签/);
});

test('多个 main 不能替人选择；输入不完整或缺少预测时不执行',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-entries-'));
  for(const name of ['one.cpp','two.cpp'])writeFileSync(join(tmp.path,name),'int main(){return 1;}');
  const ex=open(tmp.path);
  assert.equal(verificationPlan(ex).kind,'none');
  await assert.rejects(verifyProject(tmp.path,ex,{inputs:['',''],prediction:'same'}),/多个 main/);
  const {id}=ex.at('two.cpp',1);
  assert.equal(verificationPlan(ex,id).file,'two.cpp');
  await assert.rejects(verifyProject(tmp.path,ex,{id,inputs:['1'],prediction:'same'}),/两组/);
  await assert.rejects(verifyProject(tmp.path,ex,{id,inputs:['1','2']}),/预测/);
});

test('项目源码在预览后变化时拒绝运行，保留原快照供核对',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-stale-'));
  const file=join(tmp.path,'sample.test.mjs');
  const code="import test from 'node:test';\nimport {writeFileSync} from 'node:fs';\ntest('sample',()=>writeFileSync('ran','yes'));";
  writeFileSync(file,code);
  const ex=open(tmp.path);
  assert.equal(verificationPlan(ex).kind,'node');
  writeFileSync(file,'// Changed\n'+code);
  await assert.rejects(verifyProject(tmp.path,ex,{prediction:'全部通过'}),/源码已变化/);
  assert.equal(existsSync(join(tmp.path,'ran')),false);
  assert.match(ex.source('sample.test.mjs',1,0),/node:test/);
});

test('C++ 对照实际比较两份输入的输出和退出码，预测冲突也保留证据',async t=>{
  if(spawnSync('g++',['--version'],{windowsHide:true,timeout:5000}).error?.code==='ENOENT'){
    return t.skip('本机未安装 g++');
  }
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox-cpp-'));
  writeFileSync(join(tmp.path,'grade.hpp'),grade);
  writeFileSync(join(tmp.path,'main.cpp'),[
    '#include <cstdio>','#include "grade.hpp"','int main(){',
    '  int n;','  if(std::scanf("%d", &n)!=1)return 2;',
    '  int pass = grade(n);','  std::printf("%d",pass);',
    '  return pass ? 0 : 1;','}'
  ].join('\n'));
  const ex=open(tmp.path);
  const result=await verifyProject(tmp.path,ex,{inputs:['59','60'],prediction:'same'});
  assert.match(result.text,/预测冲突/);
  assert.match(result.text,/59.*退出码 1.*输出 "0"/);
  assert.match(result.text,/60.*退出码 0.*输出 "1"/);
  for(const s of result.sites)assert.match(ex.source(s.file,s.line,0),/\S/);
  assert.equal(readWorkspace(tmp.path).version,ex.project.version);
});
