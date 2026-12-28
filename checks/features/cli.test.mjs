import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtempDisposableSync,mkdirSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
const demo=fileURLToPath(new URL('../../studio/reading',import.meta.url));
const exec=promisify(execFile);
const invoke=(...args)=>exec(process.execPath,[cli,'features',...args],{
  cwd:tmpdir(),windowsHide:true,timeout:15000
});
const json=async(...args)=>JSON.parse((await invoke(...args,'--json')).stdout);

test('功能目录不输出源码；按名称和 ID 定位相同跨文件片段',async()=>{
  const menu=await json();
  const entry=menu.features.find(f=>f.name==='记录进度');
  assert.equal(entry.id,'reading:submit');
  assert.doesNotMatch(JSON.stringify(menu),/localStorage\.setItem/);
  const selected=await json(demo,entry.id);
  assert.equal(selected.version,menu.version);
  const storage=selected.blocks.find(b=>b.file==='lib/storage.js'&&b.start===4);
  assert.match(storage.code,/function save[\s\S]+localStorage\.setItem/);
  assert.equal(selected.blocks.filter(b=>b.code.includes('function update(')).length,1);
  assert.match((await invoke(demo,entry.name)).stdout,/lib\/storage\.js:4–6/);
});

test('本地目录仅做静态索引，不执行脚本，不沿链接跨目录',async()=>{
  using temp=mkdtempDisposableSync(join(tmpdir(),'glassbox-features-'));
  const root=join(temp.path,'demo');
  mkdirSync(root);
  const file=join(root,'entry.js');
  writeFileSync(file,"throw Error('不应执行');\nimport {persist as write} from './save.js';\nbutton.addEventListener('click',()=>write());");
  writeFileSync(join(root,'save.js'),"export function persist(){\n  localStorage.setItem('a','b');\n}");
  for(const dir of ['.private','node_modules','dist']){
    mkdirSync(join(root,dir));
    writeFileSync(join(root,dir,'x.js'),"button.addEventListener('hidden',()=>{});");
  }
  const external=join(temp.path,'elsewhere');
  mkdirSync(external);
  writeFileSync(join(external,'y.js'),"button.addEventListener('outside',()=>{});");
  symlinkSync(external,join(root,'linked'),'junction');
  const menu=await json(root);
  assert.equal(menu.features.length,1);
  const {blocks}=await json(root,menu.features[0].id);
  assert.deepEqual(blocks.map(b=>b.file),['entry.js','save.js']);
  assert.equal((await json(file)).features[0].groups.length,1);
  await assert.rejects(json(root,'不存在'),e=>e.code===1&&e.stdout===''&&!!JSON.parse(e.stderr).error);
  writeFileSync(join(root,'large.js'),Buffer.alloc(3*1024*1024));
  await assert.rejects(json(root),e=>e.code===1&&/3 MB/.test(JSON.parse(e.stderr).error));
});
