import test from 'node:test';
import assert from 'node:assert/strict';
import {lesson,coachPrompt} from '../../studio/features/lesson.js';

const read=(code,line=1,selection)=>lesson({'demo.cpp':code},'demo.cpp',line,selection);

test('Boundary exercises check equality and the neighbouring value without assuming an unsigned type',()=>{
  for(const [op,hit,miss] of [['>=',60,59],['>',61,60],['<=',60,61],['<',59,60],['==',60,59],['!=',59,60]]){
    const data=read('int grade(int score) {\n  if (score '+op+' 60) return 1;\n  return 0;\n}',2);
    assert.ok(data.steps[0].example.includes('为 '+hit+' 会返回 1；为 '+miss+' 则跳过'));
    assert.match(data.quizzes[0].q[0],/score.*60/);
    assert.equal(data.quizzes.filter(q=>q.line===2).length,1);
  }
  assert.equal(read('int f(unsigned int x){\n if(x<0) return -1;\n return 0;\n}').steps[0].example,undefined);
});

test('A short calculation has a walkthrough and a question about the cursor line',()=>{
  const result=read('int cost(int n, int fee) {\n  int total = n * 3;\n  total += fee;\n  return total;\n}',3);
  assert.deepEqual(result.steps.map(s=>s.line),[2,3,4]);
  assert.match(result.steps[0].detail,/n.*乘以.*3.*total/);
  assert.match(result.steps[1].detail,/total.*加上.*fee.*写回/);
  assert.match(result.steps[2].detail,/total.*调用处/);
  assert.equal(result.quizzes[0].line,3);
  assert.match(result.quizzes[0].q[0],/total/);
  assert.match(result.quizzes[0].q[1],/旧值/);
});

test('Return-only functions distinguish a comparison, arithmetic, early exit and process status',()=>{
  const check=read('bool passed(int score) { return score >= 60; }');
  assert.match(check.steps[0].detail,/score.*大于等于.*60/);
  assert.match(check.quizzes[0].q[1],/相等/);
  const mean=read('int mean(int sum,int n){return sum/n;}');
  assert.match(mean.steps[0].detail,/sum.*除以.*n/);
  assert.match(mean.quizzes[0].q[0],/除数/);
  assert.match(read('void stop(){return;}').steps[0].detail,/不带回/);
  assert.match(read('int main(){return 0;}').steps[0].detail,/退出状态/);
});

test('A selection can start inside a block comment or raw literal; disabled code is ignored',()=>{
  const code=[
    'int f(int x){ /*',
    'int ghost = 3; return ghost; */',
    'puts(R"tag("',
    'ghost = 4; return ghost; )tag");',
    'puts("x = 5; return 8;"); // return x;',
    '#if 0',
    'return 888;',
    '#endif',
    '/* while (x) */ if (x == 2) return 7;',
    'return x;',
    '}'
  ].join('\n');
  for(const start of [2,4]){
    const result=read(code,start,{start,end:9});
    assert.deepEqual(result.steps.filter(s=>s.line!==3&&s.line!==5).map(s=>s.label),['检查条件','返回结果']);
    assert.ok(result.steps.filter(s=>s.line<9).every(s=>s.label==='写出结果'));
    assert.match(result.steps.at(-2).detail,/x == 2/);
    assert.match(result.steps.at(-1).detail,/7/);
  }
});

test('A cross-file call remains navigable, but a practice prompt respects selection and sensitive lines',()=>{
  const sources={'main.c':'int main(void){\n  int first=15;\n  int result=scale(first);\n  int password=1234;\n  return result;\n}',
    'scale.c':'int scale(int n) { return n * 4; }'};
  const result=lesson(sources,'main.c',3,{start:3,end:4});
  assert.equal(result.steps.find(s=>s.target).target.file,'scale.c');
  assert.ok(result.steps.every(s=>s.line===3&&s.detail.length>0));
  const prompt=coachPrompt(result,'practice');
  assert.match(prompt,/scale\(first\)/);
  assert.doesNotMatch(prompt,/first=15|password|1234|return result|n \* 4/);
  assert.equal(lesson(sources,'scale.c',1).callers[0].line,3);
});

test('Large functions have a bounded walkthrough that includes the cursor',()=>{
  const result=read('int f(int x){\n'+'x += 1;\n'.repeat(90)+'return x;\n}',92);
  assert.ok(result.steps.length<=32);
  assert.equal(result.quizzes[0].line,92);
  assert.match(result.quizzes[0].q[0],/调用处/);
  const long=read('int f(int x){ return '+'x + '.repeat(70)+'1; }');
  assert.ok(long.steps[0].detail.length<110&&long.steps[0].code.length<=145);
});

test('A bool return converts the literal, while unsigned conversions are not guessed',()=>{
  const code='bool grade(int score){\n  if(score<0) return -1;\n  return 0;\n}';
  const data=read(code,2);
  assert.match(data.steps[0].example,/为 -1 会返回 true/);
  assert.match(data.steps[1].detail,/-1.*true/);
  assert.match(data.steps[2].detail,/0.*false/);
  const unsigned=read(code.replace('bool','unsigned int'),2);
  assert.equal(unsigned.steps[0].example,undefined);
  assert.match(unsigned.steps[1].detail,/返回类型转换/);
});

test('The grade example distinguishes non-zero truth from the exit status',()=>{
  const data=read('int main(){\n int pass = grade(-1);\n return pass ? 0 : 1;\n}',3);
  assert.match(data.steps.find(s=>s.line===3).detail,/pass.*真.*0.*假.*1.*非零.*-1.*真.*退出状态/);
});

test('A nested return does not end main, even when the selection starts inside the lambda',()=>{
  const code='int main(){\n  auto grade=[](int n) -> bool {\n    return n >= 60;\n  };\n  if (grade(59)) { return 0; }\n  return 1;\n}';
  for(const selected of [undefined,{start:3,end:3}]){
    const data=read(code,3,selected);
    const inner=data.steps.find(s=>s.line===3);
    assert.match(inner.detail,/嵌套/);
    assert.doesNotMatch(inner.detail+data.quizzes[0].q.join(''),/退出状态|结束 main/);
    if(!selected)assert.deepEqual(data.steps.filter(s=>s.detail.includes('退出状态')).map(s=>s.line),[5,6]);
  }
});

test('Different tests on one line retain their positions across literals and comments',()=>{
  const data=read('int grade(int n){\n puts("😀 if(false)"); if(n<0) return -1; /* if(0) */ if(n>=60) return 1;\n return 0;\n}',2);
  const branches=data.steps.filter(s=>s.label==='检查条件');
  assert.equal(branches.length,2);
  assert.match(branches[0].detail,/n<0/);
  assert.match(branches[1].detail,/n>=60/);
});

test('Cursor columns disambiguate two functions on one line and narrow the preview',()=>{
  const code='int first(){ return 41; } int second(){ return first()+1; }';
  const at=column=>lesson({'demo.cpp':code},'demo.cpp',1,null,'explain',undefined,column);
  assert.match(at().outline,/多个函数/);
  const b=at(code.indexOf('second'));
  assert.equal(b.name,'second');
  assert.doesNotMatch(b.snippet+JSON.stringify(b.steps),/41/);
  const a=at(b.steps.find(s=>s.target).target.column);
  assert.equal(a.name,'first');
  assert.doesNotMatch(a.snippet+JSON.stringify(a.steps),/second/);
  assert.equal(at(a.callers[0].column).name,'second');
});

test('A late conditional remains visible with its boundary and follow-up statements',()=>{
  const rows=Array.from({length:48},(_,i)=>'  if (n == '+i+') return '+i+';');
  const data=read(['int f(int n){',...rows,' return -1;','}'].join('\n'),26);
  assert.match(data.steps.find(s=>s.line===26).example,/24 会返回 24/);
  assert.ok(data.steps.some(s=>s.line===27&&s.example));
  assert.equal(data.quizzes[0].line,26);
});
