import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,mkdirSync,readFileSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCanvasStore} from './canvas-store.mjs';
import {readWorkspace} from '../workspace.mjs';

test('保存布局和批注不会改变源码指纹；源码更新才使旧证据过期',()=>{
  using dir=mkdtempDisposableSync(join(tmpdir(),'gb-canvas-'));
  const src=join(dir.path,'main.js'),store=createCanvasStore(dir.path);
  writeFileSync(src,'function save(){}');
  const {version}=readWorkspace(dir.path);
  assert.deepEqual(store.read(version).nodes,[]);
  const doc={positions:{entry:{x:1,y:2}},nodes:[{id:'entry'}],pinnedNodeIds:['store'],
    notes:[{nodeId:'store',text:'保留历史进度'}],viewport:{zoom:1.2},expanded:['callers1']};
  assert.deepEqual(store.write({...doc,staleNodeIds:['forged']},version),{...doc,version,staleNodeIds:[]});
  assert.equal(readWorkspace(dir.path).version,version);
  assert.deepEqual(JSON.parse(readFileSync(join(dir.path,'.glassbox','canvas.json'))),{...doc,version});
  writeFileSync(src,'function save(){ return 2 }');
  const next=readWorkspace(dir.path).version;
  assert.notEqual(version,next);
  assert.deepEqual(createCanvasStore(dir.path).read(next),{...doc,version,staleNodeIds:['entry','store','callers1']});
  store.write({version:next,positions:{entry:{x:5,y:6}}},next);
  const moved=store.read(next);
  assert.deepEqual(moved.notes,doc.notes);
  assert.deepEqual(moved.positions.entry,{x:5,y:6});
  assert.ok(moved.staleNodeIds.includes('store'));
});

test('拒绝路径穿越和目录链接，不读取或覆盖工程外的文件',()=>{
  using dir=mkdtempDisposableSync(join(tmpdir(),'gb-canvas-'));
  const root=join(dir.path,'root'),outside=join(dir.path,'other');
  mkdirSync(root);
  mkdirSync(outside);
  const store=createCanvasStore(root);
  assert.throws(()=>store.write({},'v','../outside'),{code:'INVALID_CANVAS_ID'});
  symlinkSync(outside,join(root,'.glassbox'),'junction');
  writeFileSync(join(outside,'canvas.json'),'{}');
  assert.throws(()=>store.read('v'),{code:'UNSAFE_CANVAS_PATH'});
  assert.throws(()=>store.write({notes:['覆写']},'v'),{code:'UNSAFE_CANVAS_PATH'});
  assert.equal(readFileSync(join(outside,'canvas.json'),'utf8'),'{}');
});
