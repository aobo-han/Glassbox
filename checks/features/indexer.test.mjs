import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {indexFeatures} from '../../studio/features/indexer.js';
import {demo as gallery} from '../../studio/importer/demo.js';
import {files as login} from '../../core/sample.mjs';

const items=f=>f.groups.flatMap(g=>g.items);
const project=(sources,id='local')=>({id,version:'v1',sources});
const inventory=project({
  'index.html':'<button id="add">进货</button><button id="remove">出库</button>',
  'js/main.js':[
    "import {receive as put} from '../stock.js';",
    "import * as stock from '../stock.js';",
    "const plus = document.querySelector('#add');",
    "plus.addEventListener('click', () => {put(); put()});",
    "document.getElementById('remove').addEventListener('click', stock.remove);",
    "globalThis.__featureScriptRan = true"
  ].join('\n'),
  'stock.js':[
    "import persist from './storage.js';",
    'export function receive(){persist(1)}',
    'export const remove = () => persist(-1);',
    'function neverCalled(){persist(0)}'
  ].join('\n'),
  'storage.js':"export default function save(delta){\n  localStorage.setItem('stock',delta);\n}",
  'unused.js':'export function receive(){console.error(42)}'
});

test('indexes two independently named actions, one shared call, never runs project scripts',()=>{
  const [receive,remove]=indexFeatures(inventory);
  assert.match(receive.name,/进货/);
  assert.match(remove.name,/出库/);
  assert.deepEqual(items(receive).map(v=>v.file),['js/main.js','stock.js','storage.js']);
  assert.deepEqual(items(receive).map(v=>v.start),[4,2,1]);
  assert.deepEqual(items(remove).map(v=>v.start),[5,3,1]);
  assert.equal(items(remove).at(-1).end,3);
  assert.equal(items(remove).at(-1).kind,'storage');
  assert.equal(globalThis.__featureScriptRan,undefined);
});

test('plain scripts, nested listeners and cyclic calls preserve call boundaries',()=>{
  const features=indexFeatures(gallery());
  const save=features.find(f=>f.name==='切换收藏');
  assert.ok(items(save).some(s=>s.file==='favorites.js'&&s.label.startsWith('saveFavorites')));
  assert.ok(!items(features.find(f=>f.name==='查看全部')).some(s=>s.file==='favorites.js'));
  const page=project({'index.html':[
    '<html>','<script>',
    'function a(){b()}',
    'function b(){a()}',
    "button.addEventListener('click',a)",
    '</script></html>'
  ].join('\n')});
  assert.deepEqual(items(indexFeatures(page)[0]).map(s=>s.focus),[5,3,4]);
});

test('handler evidence is not inferred from shared helpers, listeners or another version',()=>{
  const run=(id,kind,line)=>({id,projectId:'local',version:'v1',title:'操作',steps:[
    {file:'js/main.js',line,kind},{file:'storage.js',line:2,kind:'write'}
  ]});
  const list=indexFeatures(inventory,[
    run('add','handler',4),run('remove','handler',5),run('start','listen',4),
    {...run('other','handler',5),projectId:'elsewhere'},
    {...run('old','handler',4),version:'old'}
  ]);
  assert.deepEqual(list.find(f=>f.name.includes('进货')).runIds,['add']);
  assert.deepEqual(list.find(f=>f.name.includes('出库')).runIds,['remove']);
  assert.deepEqual(list.flatMap(f=>f.runIds).sort(),['add','remove','start']);
});

test('reading annotations remain anchored to the actual files, not an arbitrary project ID',()=>{
  const paths=['main.js','lib/books.js','lib/storage.js'];
  const sources=Object.fromEntries(paths.map(path=>[path,readFileSync(new URL('../../studio/reading/'+path,import.meta.url),'utf8')]));
  const p=project(sources,'reading');
  const index=indexFeatures(p,[
    {id:'open',version:'v1',title:'打开网页',steps:[{file:'main.js',line:29,kind:'listen'}]},
    {id:'noise',version:'v1',title:'输入',steps:[{file:'main.js',line:10,kind:'input'}]}
  ]);
  assert.deepEqual(index.map(f=>f.id),['reading:submit','reading:change','reading:load']);
  assert.deepEqual(index[2].runIds,['open']);
  const save=items(index[0]).find(v=>v.key==='save');
  assert.match(sources[save.file].split('\n')[save.focus-1],/setItem/);
  assert.ok(!items(index[1]).some(v=>v.key==='save'));
  assert.ok(!items(index[2]).some(v=>v.key==='save'));
  sources['main.js']='\n'+sources['main.js'];
  assert.ok(!indexFeatures(p).some(f=>f.id.startsWith('reading:')));
});

test('login spans browser, API, service, storage and session even in a failed login',()=>{
  const f=indexFeatures(project(login,'manyu'),[{
    id:'blocked',title:'输入不完整',version:'v1',
    steps:[{file:'web/login.js',kind:'empty',line:11}]
  }])[0];
  assert.equal(f.id,'manyu:login');
  assert.deepEqual(f.runIds,['blocked']);
  assert.deepEqual(new Set(items(f).map(it=>it.file)),new Set(Object.keys(login)));
});

test('unsupported sources remain readable, without fabricated runtime paths',()=>{
  const [f]=indexFeatures(project({'folder/file.py':'\ndef run():\n    pass'}));
  assert.equal(f.entry,'仅源码');
  assert.deepEqual(items(f).map(i=>[i.start,i.end,i.focus]),[[1,3,2]]);
  assert.deepEqual(indexFeatures(project({})),[]);
});
