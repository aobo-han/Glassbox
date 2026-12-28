import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createExplorer} from '../../core/explorer.mjs';
import {verificationPlan,verifyProject} from '../../core/explore-actions.mjs';
import {digest} from '../../studio/digest.js';
import {measure} from './questions.mjs';

const explorer=sources=>createExplorer({sources,version:digest(sources)});
test('自由提问回归：按入口、关键行、候选集合与实际证据核对独立题组',()=>{
  assert.deepEqual(measure().filter(r=>!r.pass),[]);
});

test('刷新实验绑定入口、版本和存储 API，不接受任意键或跨版本移用',async()=>{
  const sources={
    'index.html':'<button id="a">切换外观</button><button id="b">清空</button>',
    'main.js':[
      "document.querySelector('#a').onclick=()=>setMode();",
      "function setMode(){",
      "  localStorage.setItem('display','1');",
      "  localStorage.setItem('display','2');",
      "  sessionStorage.setItem('display','3');",
      "  localStorage.setItem(dynamicKey,'4');",
      "}",
      "document.querySelector('#b').onclick=()=>localStorage.setItem('display','');"
    ].join('\n'),
    'main.test.mjs':"import test from 'node:test';test('切换外观',()=>{});"
  };
  const ex=explorer(sources);
  const [{id}]=ex.search('切换外观'),other=ex.search('清空')[0].id;
  const plan=verificationPlan(ex,id);
  assert.equal(plan.kind,'node');
  assert.deepEqual(plan.experiments.map(t=>[t.storage,t.key,t.line]),
    [['localStorage','display',3],['sessionStorage','display',5]]);
  const experiment=plan.experiments[0].id;
  assert.equal(verificationPlan(ex,id,false,experiment).kind,'browser');
  assert.throws(()=>verificationPlan(ex,other,false,experiment),/实验/);
  assert.throws(()=>verificationPlan(ex,id,true,experiment),/实验/);
  assert.throws(()=>verificationPlan(ex,id,false,'other'),/实验/);
  const revised=explorer({...sources,'other.js':'function x(){}'});
  assert.throws(()=>verificationPlan(revised,id,false,experiment),/实验/);
  await assert.rejects(verifyProject('.',ex,{id,experiment:'unknown',prediction:'不会运行'}),/实验/);
});

test('从输入行到实际直接调用的带符号整数参数生成建议，不扫描无关函数与注释',()=>{
  const ex=explorer({
    'main.cpp':[
      '#include "grade.hpp"','int main(){','  int score;',
      '  if(std::scanf("%d",&score)!=1)return 2;',
      '  return judge(score);','}'
    ].join('\n'),
    'grade.hpp':[
      'inline int judge(int value){',
      '  // if(value < 99) return 1;',
      '  if(value <= -2)return -1;',
      '  if(value >= 80)return 2;',
      '  return 0;',
      '}',
      'inline int unused(int value){ if(value>7)return 4; return 0; }'
    ].join('\n')
  });
  const items=verificationPlan(ex).experiments;
  assert.deepEqual(items.map(x=>[x.file,x.line,x.inputs]),[
    ['grade.hpp',3,['-2','-1']],['grade.hpp',4,['79','80']]
  ]);
  assert.deepEqual(verificationPlan(ex,ex.search('judge')[0].id).experiments,items);
  assert.equal(verificationPlan(ex,ex.search('unused')[0].id).experiments,undefined);
});

test('不把多组输入、无符号数或无法追踪的表达式当成单整数边界',()=>{
  const prior=explorer({'main.cpp':'int main(){ int n=0; if(n>5)return 1; std::cin>>n; return n; }'});
  assert.equal(verificationPlan(prior).experiments,undefined);
  for(const code of ['unsigned int n; std::cin>>n;', 'int n; int b; std::cin>>n>>b;',
    'int n; scanf("%x",&n);','int n=7;','int n; int x; std::cin>>x; n=x+1;']){
    const ex=explorer({'main.cpp':'int main(){'+code+'\nif(n>9)return 1; return 0;}'});
    assert.equal(verificationPlan(ex).experiments,undefined,code);
  }
});
