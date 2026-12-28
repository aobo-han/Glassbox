import assert from 'node:assert/strict';
import test from 'node:test';
import {createExplorer} from '../../core/explorer.mjs';

function settings(){
  return createExplorer({sources:{
    'index.html':'<button id="save">保存</button><button id="switch">切换</button>'+
      '<button id="loc">记录坐标</button><button id="reset">还原显示设置</button>',
    'ui.js':[
      "document.querySelector('#save').onclick=()=>sessionStorage.setItem('draft', 'theme');"+
      "document.querySelector('#switch').onclick=()=>localStorage.setItem('theme','dark');",
      "document.querySelector('#loc').onclick=()=>localStorage.setItem('position','3');",
      "document.querySelector('#reset').onclick=()=>localStorage.removeItem('theme');",
      "const active=localStorage.getItem('theme');",
      "sessionStorage.getItem('theme');"
    ].join('\n')
  }});
}

test('同一行上两个监听器分别解析存储键，泛动作不覆盖具体对象；追问位置与切换主题不同',()=>{
  const ex=settings(),theme=ex.search('切换')[0].id,draft=ex.search('保存')[0].id;
  const first=ex.answer('夜间配色没保存下来，刷新又变白了');
  assert.equal(first.featureId,theme);
  assert.deepEqual([...new Set(first.sites.map(s=>s.line))],[1,4]);
  assert.equal(ex.answer('点击保存会写入哪？').featureId,draft);
  for(const q of ['保存在哪里？','写入的具体位置在哪儿？','存储位置','从哪个代码位置取回？']){
    const next=ex.answer(q,theme);
    assert.equal(next.featureId,theme,q);
    assert.match(next.text,/localStorage.*theme/);
  }
  assert.equal(ex.answer('那没写完的内容呢？',theme).featureId,draft);
  assert.equal(ex.answer('深色配色是在哪清除的？',draft).featureId,ex.search('还原显示设置')[0].id);
  assert.equal(ex.answer('刚才的位置怎么不见了？',draft).featureId,ex.search('记录坐标')[0].id);
  assert.equal(ex.answer('密码为什么不对？',draft).featureId,undefined);
});

test('短控件名嵌在长控件名里时只算一次；真正提到两个入口时同时展示',()=>{
  const ex=createExplorer({sources:{
    'index.html':'<button id="add">收藏</button><button id="del">取消收藏</button>',
    'app.js':"document.querySelector('#add').onclick=()=>pin();\ndocument.querySelector('#del').onclick=()=>unpin();"
  }});
  assert.equal(ex.answer('取消收藏是怎么实现的？').featureId,ex.search('取消收藏')[0].id);
  const comparison=ex.answer('收藏和取消收藏各自调用谁？');
  assert.equal(comparison.featureId,undefined);
  assert.deepEqual(comparison.sites.map(s=>s.line).sort(),[1,2]);
  for(const correction of ['不是收藏，而是取消收藏','不是收藏，我问的是「取消收藏」','取消收藏，不是收藏','不是收藏，我想定位取消收藏']){
    assert.equal(ex.answer(correction,ex.search('收藏')[0].id).featureId,ex.search('取消收藏')[0].id,correction);
  }
  assert.equal(ex.answer('收藏是不是和取消收藏用的同一个函数？').featureId,undefined);
  assert.equal(ex.answer('不是说必须先收藏才能取消收藏吗？').featureId,undefined);
});

test('对同一状态按实际加减方向缩小范围，只给出关联函数的真实判断，不采纳注释和无关分支',()=>{
  const ex=createExplorer({sources:{
    'index.html':'<button id="a">领取积分</button><button id="b">兑换积分</button><button id="c">调出指引</button>',
    'app.js':[
      'let balance=0;',
      'function grant(){',
      '  // if (balance >= 999) return;',
      '  function unused(){if(balance > 1000) return;}',
      '  if(balance >= 8) return;',
      '  balance++;',
      '}',
      'document.querySelector("#a").onclick=grant;',
      'document.querySelector("#b").onclick=()=>{',
      '  if(balance <= 0) return;',
      '  balance -= 1;',
      '};',
      'document.querySelector("#c").onclick=()=>alert("if (balance > 3)");'
    ].join('\n')
  }});
  const up=ex.answer('我的积分为什么不能继续增加？');
  assert.equal(up.featureId,ex.search('领取积分')[0].id);
  assert.match(up.text,/balance >= 8/);
  assert.deepEqual(up.sites.filter(s=>s.label.includes('判断')).map(s=>s.line),[5]);
  const down=ex.answer('积分减少的下限在哪？',up.featureId);
  assert.equal(down.featureId,ex.search('兑换积分')[0].id);
  assert.match(down.text,/balance <= 0/);
  assert.deepEqual(ex.answer('哪个条件在拦住它？',down.featureId).sites.map(s=>s.line),[10]);
  assert.equal(ex.answer('积分究竟有哪些规则？').featureId,undefined);
  assert.equal(ex.answer('为什么汽油增加后飞机反而飞得更慢？').featureId,undefined);
  assert.match(ex.answer('调出指引的上限在哪？').text,/未识别/);
});

test('按文件区分同名实现，限定完整标识符；明确询问后端时能定位内联 fetch',()=>{
  const ex=createExplorer({sources:{
    'lib/a.c':'int adjust(){return 1;}','lib/b.c':'int adjust(){return 2;}',
    'index.html':'<button id="send">保存报告</button>',
    'app.js':"document.querySelector('#send').onclick=()=>{\n  fetch('/report');\n};"
  }});
  assert.equal(ex.answer('谁调用了 adjust()？').featureId,undefined);
  assert.equal(ex.answer('lib/b.c 的 adjust() 返回什么？').sites[0].file,'lib/b.c');
  assert.equal(ex.answer('readjusted 的行为？').featureId,undefined);
  const network=ex.answer('点击保存报告后请求发到哪个接口？');
  assert.match(network.text,/请求候选/);
  assert.equal(network.sites[0].line,2);
});

test('实验只给出选中入口能到达的 setItem 字符串键和真实位置，不复制值',()=>{
  const ex=createExplorer({sources:{
    'index.html':'<button id="ok">确认</button><button id="other">另一个</button>',
    'panel.js':"import {store} from './prefs.js';\ndocument.querySelector('#ok').onclick=()=>store();\n"+
      "document.querySelector('#other').onclick=()=>localStorage.setItem('other',data);",
    'prefs.js':[
      'export function store(){',
      "  localStorage.setItem('size',data);",
      "  sessionStorage.setItem('size','private');",
      "  localStorage.getItem('read');",
      "  localStorage.setItem(dynamic,other);",
      "  // localStorage.setItem('fake',value);",
      '}'
    ].join('\n')
  }});
  assert.deepEqual(ex.storageWrites(ex.search('确认')[0].id),[
    {storage:'localStorage',key:'size',file:'prefs.js',line:2},
    {storage:'sessionStorage',key:'size',file:'prefs.js',line:3}
  ]);
  assert.deepEqual(ex.storageWrites('stale'),[]);
});

test('实测追问保留报告，区分未刷新、旧版与其他入口，项目级测试不要求预先选定入口',()=>{
  const ex=settings(),id=ex.search('切换')[0].id;
  const report={kind:'browser',text:'对照：移除后显示发生了变化',sites:[],others:[]};
  const ask=(q,r)=>ex.answer(q,id,undefined,r);
  assert.match(ask('刷新后实际发生了什么？',report).text,/没有实测刷新/);
  report.experiment={kind:'reload'};
  assert.equal(ask('刷新对照中两组结果一样吗？',report).text,report.text);
  assert.doesNotMatch(ask('实际发生了什么？',{...report,historicalVersion:'old'}).text,/移除后/);
  assert.doesNotMatch(ask('还原显示设置的实际结果呢？',report).text,/移除后/);
  const changed=ask('草稿这次实际写入哪里？',report);
  assert.equal(changed.featureId,ex.search('保存')[0].id);
  assert.match(changed.text,/没有.*同版实测/);
  assert.doesNotMatch(changed.text,/移除后/);
  const failed={file:'a.test.mjs',line:9,label:'失败 · 写入'};
  const result={kind:'node',text:'1 通过，1 失败',sites:[{...failed,line:2,label:'通过 · 回读'},failed]};
  assert.deepEqual(ex.answer('哪一项失败了？',undefined,undefined,result).sites,[failed]);
  assert.equal(ask('两组输出是什么？',{kind:'native',text:'A 退出码 0；B 退出码 1',sites:[]}).kind,'observation');
});
