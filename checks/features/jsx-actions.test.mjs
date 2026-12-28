import test from 'node:test';
import assert from 'node:assert/strict';
import {jsxActions} from '../../integrations/jsx-actions.mjs';

test('JSX：同名控件的列位置不同，条件文案与含图标的按钮链接到实际点击绑定',()=>{
  const file='src/Book.tsx';
  const text=[
    'export function Book({saved}: {saved:boolean}) {',
    '  const save = (flag: boolean) => { setSaved(flag) };',
    '  return <>',
    '    <button onClick={() => save(true)}><Star/><span>收藏</span></button><button onClick={() => save(false)}>收藏</button>',
    '    <button',
    '      onClick={() => save(!saved)}>{saved ? "取消收藏" : "添加收藏"}</button>',
    '    <a aria-label="阅读进度" onClick={start}><Icon/></a>',
    '    <button title="关闭" onClick={close}><Close/></button>',
    '  </>',
    '}'
  ].join('\n');
  const rows=jsxActions({[file]:text});
  assert.deepEqual(rows.map(r=>r.name),['收藏','收藏','取消收藏','添加收藏','阅读进度','关闭']);
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
  assert.deepEqual(rows.slice(0,2).map(r=>r.action.column),[text.split('\n')[3].indexOf('onClick'),text.split('\n')[3].lastIndexOf('onClick')]);
  assert.deepEqual(rows[2].action,{file,line:6,column:6,label:'取消收藏',tag:'button'});
  assert.equal(rows[2].groups[0].items[0].focus,6);
  assert.equal(rows[2].groups[1].items[0].focus,2);
  assert.equal(rows[2].groups[2].items.at(-1).label,'setSaved(flag)');
});

test('JSX：同名函数只在所属组件内解析，排除测试文件、无效语法、注释和动态文案',()=>{
  const text=[
    'function First(){const run=()=>add();return <button onClick={run}>加一</button>}',
    'function Second(){return <button onClick={run}>减一</button>;function run(){sub()}}',
    'function Third({run}){return <button onClick={run}>重置</button>}',
    'function run(){outer()}',
    '// <button onClick={run}>忽略</button>',
    'const x=<Control onClick={run}>组件属性</Control>',
    'const y=<button onClick={run}>{row.title}</button>'
  ].join('\n');
  const rows=jsxActions({'src/App.jsx':text,'src/App.spec.jsx':text,'src/__tests__/A.jsx':text,
    'node_modules/widgets/A.jsx':text,'src/B.tsx':'<button onClick={broken}>'});
  assert.deepEqual(rows.map(r=>r.name),['加一','减一','重置']);
  assert.deepEqual(rows.map(r=>r.groups[2]?.items[0].label),['add()','sub()',undefined]);
});
