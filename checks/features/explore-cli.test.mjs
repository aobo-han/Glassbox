import assert from 'node:assert/strict';
import {execFileSync,execFile} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
function run(cwd,commands,args=['explore']){
  return execFileSync(process.execPath,[cli,...args],{
    cwd,encoding:'utf8',windowsHide:true,timeout:20000,input:commands.join('\n')+'\n',
    env:{...process.env,GLASSBOX_EXPLORATIONS_DIR:join(cwd,'.explorations')}
  });
}

function example(root){
  mkdirSync(join(root,'成绩 计算'));
  writeFileSync(join(root,'main.cpp'),'#include "成绩 计算/grade.hpp"\nint main() {\n  return grade(59);\n}');
  writeFileSync(join(root,'成绩 计算','grade.hpp'),'int grade(int n){\n  if(n >= 60) return 1;\n  return 0;\n}');
}

test('两个终端同时保存不覆盖；按问题筛选、删除或取消只影响选中的记录',async()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox 多端 '));
  const cwd=temp.path;
  example(cwd);
  const save=question=>new Promise((ok,fail)=>{
    const child=execFile(process.execPath,[cli,'explore'],{
      cwd,windowsHide:true,timeout:15000,env:{...process.env,GLASSBOX_EXPLORATIONS_DIR:join(cwd,'.explorations')}
    },(err,out)=>err?fail(err):ok(out));
    child.stdin.end('1\n'+question+'\nw\nq\n');
  });
  for(const output of await Promise.all([save('第一组输入的结果'),save('第二组输入的结果')]))assert.match(output,/已保存到本机/);
  assert.match(run(cwd,['l','q']),/探索记录 · 2 条/);
  assert.match(run(cwd,['l 第二组','r 1','b','d 1','取消','q']),/探索记录 · 1 条[\s\S]*已恢复本机记录[\s\S]*第二组输入[\s\S]*已取消/);
  assert.match(run(cwd,['l 第二组','d 1','删除','q']),/已删除所选记录/);
  const output=run(cwd,['l','1','q']);
  assert.match(output,/探索记录 · 1 条[\s\S]*第一组输入/);
  assert.doesNotMatch(output,/第二组输入/);
});

test('一次会话从目录跨文件下钻、提问、返回、翻页和搜索，不必重输命令',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox 探索 '));
  const cwd=temp.path;
  example(cwd);
  writeFileSync(join(cwd,'more.cpp'),Array.from({length:9},(_,i)=>'int f'+i+'(){return '+i+';}').join('\n'));
  const out=run(cwd,['1','1','谁调用它','b','b','目录','n','/grade','1','s','q']);
  assert.match(out,/功能目录[\s\S]*程序入口 main[\s\S]*可能调用 grade[\s\S]*函数 grade · 成绩 计算\/grade.hpp:1/);
  assert.match(out,/谁调用它[\s\S]*main → grade\(\)[\s\S]*main.cpp:3[\s\S]*函数 grade · [\s\S]*程序入口 main · /);
  assert.match(out,/第 2 \/ 2 页[\s\S]*搜索「grade」[\s\S]*源码结构 · 函数 grade[\s\S]*main.cpp:3/);
  assert.doesNotMatch(out,/Glassbox：|正在验证/);
});

test('跨会话保留问题和具体位置，源码变化后不把旧行号套到新版',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox 记录 '));
  const cwd=temp.path;
  example(cwd);
  const path='成绩 计算/grade.hpp:2';
  const saved=run(cwd,[path,'返回值是什么','w','q']);
  assert.match(saved,/已保存到本机/);
  const restored=run(cwd,['r','b','q']);
  assert.match(restored,/已恢复本机记录[\s\S]*返回值是什么[\s\S]*函数 grade · 成绩 计算\/grade.hpp:2/);
  writeFileSync(join(cwd,'main.cpp'),'int main(){return 0;}');
  const stale=run(cwd,['r','d','删除','r','q']);
  assert.match(stale,/源码版本已变化[\s\S]*已删除[\s\S]*没有保存/);
  assert.doesNotMatch(stale,/已恢复本机记录/);
});

test('预览对照后仍需明确选择运行；无参重定向返回帮助，而不启动交互',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox verify '));
  const cwd=temp.path;
  example(cwd);
  const out=run(cwd,['1','v','59','60','2','取消','b','q']);
  assert.match(out,/输入 A[\s\S]*输入 B[\s\S]*确认[\s\S]*未运行项目[\s\S]*功能目录/);
  assert.doesNotMatch(out,/正在验证/);
  assert.match(run(cwd,['1'],[]),/explore \[目录\]/);
  assert.match(run(cwd,[],['features']),/内置示例「拾页」[\s\S]*features \./);
});

test('实验目录展示整数边界，可改写建议且预览不会运行程序',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox boundary '));
  const cwd=temp.path;
  writeFileSync(join(cwd,'main.cpp'),[
    '#include <iostream>','int main(){','  int count;','  std::cin >> count;',
    '  if (count > 12) return 2;','  return 0;','}'
  ].join('\n'));
  const out=run(cwd,['/main','1','x','1','','15','2','取消','x 8','q']);
  assert.match(out,/x 边界实验[\s\S]*可选实验[\s\S]*main\.cpp:5[\s\S]*输入 A（建议 12）[\s\S]*输入 B（建议 13）/);
  assert.match(out,/未运行项目[\s\S]*请选择当前列表中的实验编号/);
  assert.doesNotMatch(out,/正在验证|Glassbox：/);
});

test('项目同时有 Node 测试时，刷新对照只预览选中的存储键，预测和确认都不能为空',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox contrast '));
  const cwd=temp.path;
  writeFileSync(join(cwd,'index.html'),'<button id="pin">收藏商品</button><script src="shop.js"></script>');
  writeFileSync(join(cwd,'shop.js'),"document.querySelector('#pin').onclick=()=>localStorage.setItem('star','1');");
  writeFileSync(join(cwd,'shop.test.mjs'),"import test from 'node:test';test('收藏商品',()=>{});");
  const out=run(cwd,['/收藏商品','1','实验 1','','x 1','会保留','取消','q']);
  assert.match(out,/x 刷新对照[\s\S]*localStorage.*star[\s\S]*两组刷新[\s\S]*未运行项目/);
  assert.equal(out.match(/未运行项目/g)?.length,2);
  assert.doesNotMatch(out,/正在对照|正在验证|正在自动点击|Glassbox：/);
});

test('主动验证后可按需查看线程、保存结果并恢复，恢复不会重新执行测试',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox 实测 '));
  const cwd=temp.path;
  writeFileSync(join(cwd,'progress.test.mjs'),[
    "import {test} from 'node:test';",
    "import {appendFileSync} from 'node:fs';",
    "test('更新进度',()=>appendFileSync('count.txt','x'));"
  ].join('\n'));
  const out=run(cwd,['v','更新会通过','运行','t','b','w','q']);
  assert.match(out,/项目测试实测：1 通过[\s\S]*运行线程[\s\S]*主线程[\s\S]*已保存到本机/);
  const resume=run(cwd,['r','1','q']);
  assert.match(resume,/已恢复本机记录[\s\S]*更新会通过[\s\S]*progress.test.mjs:3[\s\S]*appendFileSync/);
  assert.equal(readFileSync(join(cwd,'count.txt'),'utf8'),'x');
});

test('同一处存储由两个入口共用：追问、翻动源码、验证和续查都留在选中的功能',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox 共用 '));
  const cwd=temp.path;
  writeFileSync(join(cwd,'index.html'),'<button id="show">显示记录</button><button id="save">保存记录</button>');
  writeFileSync(join(cwd,'main.js'),[
    'import {read,write} from "./storage.js";',
    "document.querySelector('#show').addEventListener('click',()=>read());",
    "document.querySelector('#save').addEventListener('click',()=>write());"
  ].join('\n'));
  writeFileSync(join(cwd,'storage.js'),[
    'function shared(mode) {',
    '  if(mode==="get") return localStorage.getItem("count");',
    '  localStorage.setItem("count", "1");',
    '}',
    'export function read(){return shared("get")}',
    'export function write(){return shared("set")}',
    '// Additional lines of source\n'.repeat(8)
  ].join('\n'));
  writeFileSync(join(cwd,'record.test.mjs'),[
    "import {test} from 'node:test';",
    "import {appendFileSync} from 'node:fs';",
    "import {write} from './storage.js';",
    "test('保存记录',()=>{",
    "  Object.defineProperty(globalThis,'localStorage',{value:{setItem:(k,v)=>appendFileSync('count.txt',v)}});",
    "  write();",
    "});"
  ].join('\n'));
  const out=run(cwd,['/保存记录','1','存到哪里？','1',']','b','s','v','保存记录会通过','运行','1','w','b','q']);
  assert.match(out,/保存记录 · storage\.js:\d+[\s\S]*保存记录 · storage\.js:10[\s\S]*源码结构 · 保存记录/);
  assert.match(out,/运行验证[\s\S]*验证位置 · 保存记录 · record\.test\.mjs:4[\s\S]*已保存到本机[\s\S]*运行验证/);
  assert.doesNotMatch(out,/显示记录 · storage\.js:/);
  const again=run(cwd,['r','b','b','e','m','/显示记录','1','e','q']);
  assert.match(again,/已恢复本机记录[\s\S]*问题：存到哪里？[\s\S]*位置：保存记录 · record\.test\.mjs:4[\s\S]*保存记录会通过/);
  assert.equal(again.match(/你的预测：保存记录会通过/g)?.length,2);
  assert.match(again,/显示记录 · main\.js:2[\s\S]*当前没有验证结果/);
  assert.equal(readFileSync(join(cwd,'count.txt'),'utf8'),'1');
});

test('目录提问直接选中唯一功能，追问与验证不必先点编号；换功能不沿用旧位置和结果',()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox 提问 '));
  const cwd=temp.path;
  writeFileSync(join(cwd,'index.html'),'<button id="save">保存清单</button><button id="open">打开清单</button>');
  writeFileSync(join(cwd,'main.js'),[
    "document.querySelector('#save').addEventListener('click',()=>save());",
    "document.querySelector('#open').addEventListener('click',()=>read());",
    "function save(){localStorage.setItem('progress','1')}",
    "function read(){return localStorage.getItem('progress')}"
  ].join('\n'));
  writeFileSync(join(cwd,'actions.test.mjs'),[
    "import {test} from 'node:test';",
    "test('保存清单',()=>{});",
    "test('打开清单',()=>{});"
  ].join('\n'));
  const changed='点了打开清单后，从哪里读取？';
  const out=run(cwd,['点了保存清单之后，数据保存到了哪里？','存到哪里？','v','能写入','运行','1',changed,'e','s','q']);
  const [before,after]=out.split('本机源码 · '+changed);
  assert.match(before,/当前功能：保存清单[\s\S]*存到哪里？[\s\S]*运行验证[\s\S]*当前功能：保存清单/);
  assert.match(before,/验证位置 · 保存清单 · actions\.test\.mjs:2/);
  assert.match(after,/当前功能：打开清单[\s\S]*当前没有验证结果[\s\S]*源码结构 · 打开清单/);
  assert.doesNotMatch(after,/位置：|actions\.test\.mjs|能写入/);
});
