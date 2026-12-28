import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {explainCommand} from '../../core/explain-cli.mjs';

const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
const run=promisify(execFile);
const invoke=(cwd,...args)=>run(process.execPath,[cli,'explain',...args],{cwd,timeout:15000,windowsHide:true});
const json=async(...args)=>JSON.parse((await invoke(...args,'--json')).stdout);

test('从当前项目 main 开始，通过终端里的位置继续跨文件讲解，行号优先',async()=>{
  using project=mkdtempDisposableSync(join(tmpdir(),'讲解 项目-'));
  const dir=join(project.path,'源 码');
  mkdirSync(dir);
  writeFileSync(join(project.path,'入口.cpp'),[
    '#include "源 码/评分.hpp"','int main(){','  int n;','  std::cin >> n;',
    '  std::cout << passed(n);','  return 0;','}','// 其他内容无需输出'
  ].join('\n'));
  writeFileSync(join(dir,'评分.hpp'),'bool passed(int n){\n  if(n < 0) return false;\n  return n >= 60;\n}');
  const entry=await json(project.path);
  assert.equal(entry.kind,'explanation');
  assert.equal(entry.name,'main');
  assert.equal(entry.line,2);
  assert.doesNotMatch(JSON.stringify(entry),/其他内容无需输出|quizzes|snippet/);
  const text=(await invoke(project.path)).stdout;
  assert.match(text,/入口.cpp:2.*main/);
  assert.match(text,/→ passed\(\).*源 码\/评分.hpp:1/);
  const target=await json(project.path,'源 码/评分.hpp:1');
  assert.equal(target.name,'passed');
  assert.equal(target.callers[0].line,5);
  assert.match(target.steps.find(s=>s.example).example,/-1/);
  const point=join('源 码','评分.hpp')+':3';
  const direct=await json(project.path,point);
  assert.equal(direct.focus,3);
  assert.equal(direct.line,1);
  assert.equal(direct.id,target.id);
  const specified=(await invoke(tmpdir(),project.path,point)).stdout;
  assert.match(specified,/源 码\/评分.hpp:3[^\n]*passed[^\n]*\s+第 3 行.*60/);
  assert.equal(specified.match(/^第 2 行/gm)?.length,1);
  assert.match(specified,/第 2 行.*-1.*false/);
  assert.doesNotMatch(specified,/答辩|测验/);
  const absolute=await json(dir,join(project.path,'入口.cpp')+':4');
  assert.equal(absolute.name,'main');
  assert.equal(absolute.focus,4);
});

test('无 main 时仅有一个函数可直接解释，多个同名函数可用位置或 ID 区分',async()=>{
  using project=mkdtempDisposableSync(join(tmpdir(),'glassbox-c-'));
  const root=project.path;
  writeFileSync(join(root,'one.c'),'static int score(){\n  return 1;\n}');
  const only=await json(root);
  assert.equal(only.name,'score');
  writeFileSync(join(root,'two.c'),'\nstatic int score(){\n  return 2;\n}');
  const menu=await json(root);
  assert.equal(menu.kind,'choices');
  assert.deepEqual(menu.choices.map(c=>c.file),['one.c','two.c']);
  assert.deepEqual(await json(root,'.','score'),menu);
  const text=(await invoke(root,'.','score')).stdout;
  assert.match(text,/one.c:1/);
  assert.match(text,/two.c:2/);
  const byID=await json(root,'.',menu.choices[1].id);
  assert.equal(byID.file,'two.c');
  assert.deepEqual(await json(root,'two.c:2'),byID);
  assert.equal((await json(root,'one.c','score')).name,'score');
});

test('多个入口可按位置选择；按函数名查看单行条件时只讲一次边界',async()=>{
  using project=mkdtempDisposableSync(join(tmpdir(),'glassbox-examples-'));
  const root=project.path;
  writeFileSync(join(root,'demo.c'),'int main(){return 0;}');
  writeFileSync(join(root,'score.c'),[
    'int pass(int score){','  if (score >= 60) return 1;','  return 0;','}',
    'int main(){return pass(60);}'
  ].join('\n'));
  const menu=await json(root);
  assert.deepEqual(menu.choices.map(c=>c.name),['main','main']);
  assert.equal((await json(root,'score.c:5')).name,'main');
  const text=(await invoke(root,'.','pass')).stdout;
  assert.equal(text.match(/^第 2 行/gm)?.length,1);
  assert.match(text,/第 2 行.*60.*返回 1.*59/);
  assert.doesNotMatch(text,/若有 else|把 1 的值交回/);
});

test('无效选择给出错误，项目内定位不越出目录',async()=>{
  using project=mkdtempDisposableSync(join(tmpdir(),'glassbox-errors-'));
  const root=join(project.path,'project');
  mkdirSync(root);
  writeFileSync(join(root,'a.c'),'int main(){ return 0; }');
  writeFileSync(join(project.path,'other.c'),'int other(){ return 1; }');
  for(const [selector,message] of [
    ['a.c:0',/行号/],['a.c:2',/行号/],['../other.c:1',/找不到/],['missing',/未找到/],
    ['native:1234567891234567',/未找到这个函数/]
  ]){
    await assert.rejects(json(root,'.',selector),error=>{
      assert.equal(error.code,1);
      assert.match(JSON.parse(error.stderr).error,message);
      return true;
    });
  }
  await assert.rejects(invoke(root,'../other.c:1'),{stderr:/超出当前项目/});
  await assert.rejects(invoke(root,'missing.c:1'),{stderr:/找不到/});
  await assert.rejects(invoke(root,'.','--try','x'),{code:1});
});

test('同一物理行可按名称或 ID 精确查看函数，行号单独使用时列出候选',async()=>{
  using project=mkdtempDisposableSync(join(tmpdir(),'glassbox-oneline-'));
  writeFileSync(join(project.path,'a.cpp'),'int one(){ return 11; } int two(){ return 22; }');
  const menu=await json(project.path,'a.cpp:1');
  assert.equal(menu.kind,'choices');
  assert.deepEqual(menu.choices.map(c=>c.name),['one','two']);
  for(const [selector,n] of [['one',11],[menu.choices[1].id,22]]){
    const data=await json(project.path,'.',selector);
    assert.equal(data.steps.length,1);
    assert.match(data.steps[0].detail,new RegExp(String(n)));
    assert.doesNotMatch(data.steps[0].code,new RegExp(String(33-n)));
  }
});

test('顺着终端的更多步骤能从头读到末行，不跳回函数开头',()=>{
  using project=mkdtempDisposableSync(join(tmpdir(),'glassbox-pages-'));
  const rows=['int grade(int n){',
    ...Array.from({length:34},(_,i)=>'  n += '+i+';'),
    ...Array.from({length:38},(_,i)=>'  if (n == '+i+') return '+i+';'),
    '  return -1;','}'];
  writeFileSync(join(project.path,'a.c'),rows.join('\n'));
  const seen=new Set();
  let cursor=1;
  while(cursor){
    const {lines}=explainCommand(project.path,'a.c:'+cursor);
    for(const text of lines){
      const match=text.match(/^第 (\d+) 行/);
      if(match)seen.add(Number(match[1]));
    }
    const next=lines.find(t=>t.startsWith('更多步骤'))?.match(/a\.c:(\d+)/);
    if(!next)break;
    assert.ok(Number(next[1])>cursor&&Number(next[1])<=rows.length);
    cursor=Number(next[1]);
  }
  assert.equal(seen.size,rows.length-2);
  assert.ok(seen.has(rows.length-1));
});
