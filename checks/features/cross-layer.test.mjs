import assert from 'node:assert/strict';
import {test} from 'node:test';
import {indexFeatures} from '../../studio/features/indexer.js';

const index=sources=>indexFeatures({id:'local',version:'test',sources});
const items=feature=>feature.groups.flatMap(g=>g.items);

test('同名控件取局部模板名；跟随动态导入、重导出到存储函数',()=>{
  const features=index({
    'index.html':'<button id="go">回首页</button>',
    'ui/shell.js':[
      'root.innerHTML=\x60<button id="drawer-go"><i></i><span>另存副本</span></button>\x60;',
      "const $=id=>root.getElementById('drawer-'+id);"
    ].join('\n'),
    'ui/main.js':[
      "$('go').onclick=async()=>{",
      "  const {save:write}=await import('./entry.js');",
      '  await write();',
      '};',
      'options.onToken=handle;'
    ].join('\n'),
    'ui/entry.js':"export {persist as save} from './db.js';",
    'ui/db.js':"export function persist(){return new Promise(resolve=>{indexedDB.open('db').onsuccess=resolve})}"
  });
  const entry=features.find(f=>f.name==='另存副本');
  assert.ok(entry);
  assert.ok(!features.some(f=>f.name.includes('Token')));
  assert.deepEqual(items(entry).map(p=>[p.file,p.start,p.end,p.kind]),[
    ['ui/main.js',1,4,'event'],['ui/db.js',1,1,'storage']
  ]);
});

test('从请求参数跟进同路径的 Node 分支，只关联对应的服务端处理器',()=>{
  const features=index({
    'app.js':[
      "import {send as post} from './api.js';",
      "run.onclick=()=>post('/jobs/run',{});",
      "list.onclick=()=>post('/jobs/list',{});",
      "misc.onclick=()=>show('/jobs/list');",
      'function show(value){return value}'
    ].join('\n'),
    'api.js':"export function send(url,data){return fetch(url,{method:'POST',body:data})}",
    'server.mjs':[
      'function serve(req,res){',
      "  if(req.method!=='POST')return;",
      "  if(req.url==='/jobs/run'||req.url==='/jobs/list'){",
      "    return req.url.endsWith('/run')",
      "      ?import('./tasks.mjs').then(m=>m.start())",
      "      :import('./tasks.mjs').then(({query})=>query());",
      '  }',
      '}'
    ].join('\n'),
    'tasks.mjs':'export function start(){}\nexport function query(){}'
  });
  const targets=prefix=>items(features.find(f=>f.entry.startsWith(prefix))).filter(p=>p.file==='tasks.mjs');
  assert.deepEqual(targets('app.js:2').map(i=>i.label),['start()']);
  assert.deepEqual(targets('app.js:3').map(i=>i.label),['query()']);
  assert.deepEqual(targets('app.js:4'),[]);
  assert.deepEqual(targets('server.mjs:3 · POST /jobs/run').map(i=>i.label),['start()']);
  assert.deepEqual(targets('server.mjs:3 · POST /jobs/list').map(i=>i.label),['query()']);
});

test('同路径多方法只关联明确的目标；不把前缀或同名辅助函数误认为接口',()=>{
  const features=index({
    'app.js':[
      "show.onclick=()=>fetch('/documents');",
      "edit.onclick=()=>fetch('/documents',{method:'POST'});",
      "unknown.onclick=()=>fetch('/documents',options);",
      "other.onclick=()=>fetch('/documents/archive');"
    ].join('\n'),
    'api.mjs':[
      'function serve(req){',
      "  if(req.method==='GET'){if(req.url==='/documents')return view()}",
      "  if(req.method!=='POST')return;",
      "  if(req.url!=='/documents')return;",
      '  save();',
      '}',
      'function view(){}',
      'function save(){}'
    ].join('\n')
  });
  const calls=features.filter(f=>f.entry.startsWith('app.js')).map(f=>items(f)
    .filter(i=>i.file==='api.mjs'&&i.kind==='function').map(i=>i.label));
  assert.deepEqual(calls,[['view()'],['save()'],[],[]]);
});

test('按钮工厂转交的回调是独立操作，常量请求定位到服务端，测试页不冒充操作',()=>{
  const sources={
    'checks/demo.js':"button.onclick=()=>sample()",
    'ui.js':[
      'function button(label,callback){el.onclick=callback}',
      "function toolbar(run){button('执行任务',run)}",
      "const endpoint='/run';",
      "function start(){fetch(endpoint,{method:'POST'})}",
      'toolbar(start);'
    ].join('\n'),
    'server.js':"app.post('/run',()=>work()); function work(){}"
  };
  const all=index(sources);
  assert.equal(all.some(f=>f.entry.startsWith('checks/')),false);
  const action=all.find(f=>f.category==='action');
  assert.equal(action.name,'执行任务');
  assert.ok(items(action).some(p=>p.label==='start()'));
  assert.ok(items(action).some(p=>p.label==='work()'));
  assert.equal(all.find(f=>f.category==='api').name,'POST /run');
  assert.ok(!items(all.find(f=>f.category==='event')).some(p=>p.label==='start()'));
  assert.ok(index({'checks/demo.js':sources['checks/demo.js']})[0].entry.startsWith('checks/'));
});
