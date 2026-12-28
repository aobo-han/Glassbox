import assert from 'node:assert/strict';
import test from 'node:test';
import {createExplorer} from '../../core/explorer.mjs';

const explorer=sources=>createExplorer({sources});

test('从重开时的位置差异找到写入、读回和共用入口，区分显示提示与存储',()=>{
  const q='我刚刚明明翻到第三步，为什么下次打开又回到第二步了？';
  const ex=explorer({
    'index.html':'<button id="pin">留个标记</button><button id="show">接着看</button><button id="copy">复制网址</button>',
    'viewer.js':[
      "import {put,get} from './marks.js';",
      "function toast(){document.title='OK'}",
      'function pin(){',
      '  const item={cursor:active};',
      '  put(item);toast();',
      '}',
      "document.querySelector('#pin').onclick=pin;",
      "document.querySelector('#show').onclick=()=>get();",
      "document.querySelector('#copy').onclick=()=>toast();"
    ].join('\n'),
    'marks.js':[
      'function table(action){',
      '  const db=indexedDB.open("map");',
      '  return action(db.result.transaction("points").objectStore("points"));',
      '}',
      'export function put(value){return table(t=>t.put(value))}',
      'export function get(){return table(t=>t.getAll())}'
    ].join('\n'),
    'help.js':'const example="'+q+'";',
    'checks/fixture.test.mjs':'// '+q
  });
  const a=ex.answer(q);
  assert.equal(a.featureId,ex.search('留个标记')[0].id);
  assert.deepEqual(ex.answer(q,a.featureId,{}),a);
  assert.match(a.text,/可能.*留个标记[\s\S]*IndexedDB.*points[\s\S]*运行结果/);
  const code=a.sites.map(s=>ex.source(s.file,s.line,0)).join('\n');
  assert.match(code,/cursor:active/);
  assert.match(code,/t\.put/);
  assert.match(code,/t\.getAll/);
  assert.doesNotMatch(code,/example|toast\(\)\{/);
  const shared=ex.answer('谁还会用到这里？',a.featureId);
  assert.deepEqual(shared.sites.map(s=>s.line),[8]);
  assert.equal(ex.answer('重开后从哪里读回来？',a.featureId).sites[0].line,6);
});

test('用页面外观描述查持久化；同名键只配对相同 API 的字面量读写',()=>{
  const ex=explorer({
    'index.html':'<button id="switch">切一下</button><button id="draft">稍后继续</button>',
    'app.js':[
      "document.querySelector('#switch').onclick=()=>localStorage.setItem('theme', 'dark');",
      "document.querySelector('#draft').onclick=()=>localStorage.setItem('draft', 'abc');",
      "const initial=localStorage.getItem('theme');",
      "sessionStorage.getItem('theme');",
      "localStorage.getItem('other');",
      "localStorage.getItem(myKey);"
    ].join('\n')
  });
  const a=ex.answer('夜间模式怎么一刷新又变亮了？');
  assert.equal(a.featureId,ex.search('切一下')[0].id);
  assert.match(a.text,/同名键.*候选/);
  assert.deepEqual([...new Set(a.sites.map(s=>s.line))].sort(),[1,3]);
  assert.equal(ex.answer('从哪里读回？',a.featureId).sites[0].line,3);
  assert.equal(ex.answer('写到一半的内容重开后丢了').featureId,ex.search('稍后继续')[0].id);
});

test('同一现象对应多个功能时给可选入口，仅凭存储操作不猜对象',()=>{
  const ex=explorer({
    'index.html':'<button id="a">添加摘要</button><button id="b">标注图片</button>',
    'main.js':[
      "document.querySelector('#a').onclick=()=>localStorage.setItem('draftA',a);",
      "document.querySelector('#b').onclick=()=>localStorage.setItem('draftB',b);"
    ].join('\n')
  });
  const a=ex.answer('重开后草稿为什么没有了？');
  assert.equal(a.featureId,undefined);
  assert.doesNotMatch(a.text,/都关联到/);
  assert.deepEqual(a.sites.map(s=>s.featureId),ex.features.map(f=>f.id));
  assert.match(ex.answer('哪里写入？',a.sites[1].featureId).text,/draftB/);
  const unknown=ex.answer('遥控器怎么刷新后失灵了？');
  assert.equal(unknown.featureId,undefined);
  assert.match(unknown.text,/不能确定具体对象/);
  assert.deepEqual(ex.answer('飞船为什么不发射？').sites,[]);
});

test('多个入口关联同一读写点时，说明共同的依据并让人选择入口',()=>{
  const ex=explorer({
    'index.html':'<button id="a">上一章</button><button id="b">下一章</button>',
    'book.js':[
      'function move(page){',
      "  const before=localStorage.getItem('cursor');",
      "  if(page!==before)localStorage.setItem('cursor',page);",
      '}',
      "document.querySelector('#a').onclick=()=>move(1);",
      "document.querySelector('#b').onclick=()=>move(2);"
    ].join('\n')
  });
  const answer=ex.answer('之前的页数是怎么找回来的？');
  assert.equal(answer.featureId,undefined);
  assert.match(answer.text,/读取 book\.js:2、写入 book\.js:3，不一定每次都执行/);
  assert.deepEqual(answer.sites.map(s=>s.line).sort(),[5,6]);
});

test('未预置的文案片段、跨语言的登录线索与显式入口分别解析',()=>{
  const ex=explorer({
    'ui.jsx':'function View(){return <><button onClick={sail}>启动星际航行</button><button onClick={signIn}>Continue</button></>}',
    'other.js':'// 草稿 保存 localStorage.setItem("draft",body)'
  });
  assert.equal(ex.answer('昨天我的星际航行一直没反应？').featureId,ex.search('启动星际航行')[0].id);
  assert.equal(ex.answer('输入密码后怎么进不去？').featureId,ex.search('Continue')[0].id);
  assert.equal(ex.answer('启动星际航行在哪里？').featureId,ex.search('启动星际航行')[0].id);
  assert.equal(ex.answer('刷新以后草稿丢了怎么办？').featureId,undefined);
});
