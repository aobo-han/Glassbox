import {test} from 'node:test';
import assert from 'node:assert/strict';
import {native} from '../../studio/features/indexer-native.js';
import {indexFeatures} from '../../studio/features/indexer.js';
import {readSelection} from '../../studio/features/projects.js';

const items=f=>f.groups.flatMap(g=>g.items);
const calls=f=>f.groups.filter(g=>g.items[0].kind==='call').map(g=>g.items);

test('导入 CLion 工程时不把编译器探针的 main 当成第二个程序入口',async()=>{
  const files=[
    'src/main.cpp',
    'cmake-build-debug/CMakeFiles/3.31.6/CompilerIdCXX/CMakeCXXCompilerId.cpp',
    'cmake-build-release/generated.cpp',
    'local/CMakeFiles/3.24/CompilerIdC/CMakeCCompilerId.c'
  ].map(path=>({
    name:path.split('/').at(-1),webkitRelativePath:'作业/'+path,size:32,
    text:async()=>'int main(){return 0;}'
  }));
  const {project}=await readSelection(files,false);
  assert.deepEqual(Object.keys(project.sources),['src/main.cpp']);
  assert.deepEqual(indexFeatures(project).map(f=>f.entry),['src/main.cpp:1']);
});

test('C：从 main 找到跨文件候选、输入和输出，保留多行函数及递归的物理行号',()=>{
  const sources={
    'math.c':'/* 说明 */\nint\nsum(int n)\n{\n  if(n<=0) return 0;\n  return n + sum(n-1);\n}',
    'math.h':'#pragma once\nint sum(int n);',
    '入口.c':'#include "math.h"\nint main(void) {\n  int n;\n  if(scanf("%d",&n)==1)\n    printf("%d", sum(n));\n}'
  };
  const [main,sum,header]=indexFeatures({sources});
  assert.equal(main.name,'main');
  assert.equal(main.entry,'入口.c:2');
  assert.deepEqual(calls(main).map(([a,b])=>[a.file,a.focus,b.file,b.start,b.focus,b.end]),
    [['入口.c',5,'math.c',2,3,7]]);
  assert.deepEqual(items(main).filter(i=>['input','output','branch'].includes(i.kind)).map(i=>[i.kind,i.focus]),
    [['input',4],['output',5],['branch',4]]);
  assert.deepEqual(calls(sum).map(([a,b])=>[a.focus,b.focus]),[[6,3]]);
  assert.equal(header.name,'math.h');
  assert.equal(header.entry,'仅源码');
});

test('C++：类方法、命名空间、头文件和 JS 入口在浏览器与纯索引里能定位到同一段实现',async()=>{
  const sources={
    'app.cxx':'#include "price.hpp"\r\nint main(){\r\n  int n; std::cin >> n;\r\n  std::cout << shop::price(n);\r\n}',
    'price.hpp':'namespace shop {\ninline int price(int n) {return n*2;}\n}',
    'model.hh':'struct Item { int count() const; };',
    'model.cc':'int Item::count() const noexcept { return 1; }',
    'ui.hxx':'class Cart {\npublic:\n  int size() const {return 2;}\n};',
    'index.html':'<button id="go">确认</button><script src="./ui.js"></script>',
    'ui.js':"document.getElementById('go').addEventListener('click',()=>{});"
  };
  const files=Object.entries(sources).map(([name,content])=>({
    name,webkitRelativePath:'project/'+name,size:content.length,text:async()=>content
  }));
  const {project}=await readSelection(files,false);
  const features=indexFeatures(project),[main]=features;
  assert.equal(main.name,'main');
  assert.ok(features.some(f=>f.name.includes('确认')));
  assert.ok(features.some(f=>f.name==='Item::count'));
  assert.ok(features.some(f=>f.name==='Cart::size'));
  assert.deepEqual(items(main).filter(i=>i.kind==='input'||i.kind==='output').map(i=>i.focus),[3,4]);
  assert.deepEqual(calls(main).map(([a,b])=>[a.focus,b.file,b.focus]),[[4,'price.hpp',2]]);
  assert.deepEqual(features.filter(f=>!f.id.startsWith('js:')),native(project.sources).features);
});

test('注释、转义字符、原始字符串、预处理器续行和声明不冒充函数或调用',()=>{
  const sources={'main.cpp':[
    'int decoy(int);',
    '#define PLACE(x) \\',
    'int fake() {return x;}',
    '/* int absent() { } */',
    'int decoy(int x) {return x;}',
    'int main() {',
    '  const char *a="brace } \\" decoy()";',
    "  char end='}'; // }",
    '  const char *b=R"msg(',
    '  } int hidden() { decoy(2); }',
    '  )msg";',
    '  return 0;',
    '}'
  ].join('\n')};
  const features=indexFeatures({sources});
  assert.deepEqual(features.map(f=>f.name),['main','decoy']);
  assert.deepEqual(calls(features[0]),[]);
  assert.equal(items(features[0])[0].end,13);
});

test('重载、同名宏、跨文件静态函数、回调和对象方法不被当成确定的调用关系',()=>{
  const {features}=native({
    'math.cpp':'int scale(int x){return x;} double scale(double x){return x;}\nstatic void local(){}\nnamespace { void helper(){} }',
    'other.cpp':'void run(){} void add(){} void calc(){}',
    'main.cpp':'#define calc() 1\nint apply(void (*run)()) {run();return 0;}\nint main(){obj.add();p->run();scale(1);local();calc();helper();}'
  });
  assert.equal(new Set(features.map(f=>f.id)).size,features.length);
  assert.equal(features.filter(f=>f.name==='scale').length,2);
  assert.deepEqual(calls(features.find(f=>f.name==='apply')),[]);
  assert.deepEqual(calls(features[0]),[]);
});

test('跳过 #if 0 下的旧入口，工程里其他无法解析的文件仍可打开',()=>{
  const sources={
    'entry.c':'#if 0\nint main(){old();}\n#else\nint main(){return 0;}\n#endif',
    'broken.h':'\nvoid broken( {',
    'run.py':'print("ready")'
  };
  const [main,...others]=indexFeatures({sources});
  assert.equal(main.entry,'entry.c:4');
  assert.deepEqual(others.map(f=>f.name),['broken.h','run.py']);
  assert.ok(others.every(f=>f.entry==='仅源码'));
});

test('嵌套的匿名函数体不会成为外层函数的直接调用，普通分支中的调用仍可回查',()=>{
  const {features}=native({'code.cpp':[
    'int inner(){return 1;} int direct(){return 2;}',
    'int main(){',
    '  auto deferred=[](){return inner();};',
    '  if(direct()){return direct();}',
    '  return 0;',
    '}'
  ].join('\n')});
  const sites=calls(features[0]);
  assert.deepEqual(sites.map(([site,target])=>[site.focus,target.label]),[[4,'direct()'],[4,'direct()']]);
  assert.equal(sites[0][1].column,'int inner(){return 1;} int '.length);
});
