import { readFileSync } from 'node:fs';
import { createContext,runInContext } from 'node:vm';
import { strict as assert } from 'node:assert';
import { sites, create, source } from './probe.js';
import { countTrace, diff } from './replay.js';
import { trial } from './adapter.js';

const code=readFileSync(new URL('./upstream/game.js',import.meta.url),'utf8');
assert.equal(source,code);
const handlers={},ctx={
  clearRect(){this.rects=[]; this.texts=[]},
  fillRect(x,y,w,h){this.rects.push({x,y,w,h,color:this.fillStyle})},
  fillText(text,x,y){this.texts.push({text,x,y,color:this.fillStyle,font:this.font})},
};
let raf;
const raw=createContext({
  document:{
    body:{style:{},appendChild(){}},
    createElement(){return {getContext(){return ctx}}},
    addEventListener(name,fn){handlers[name]=fn}
  },
  requestAnimationFrame(fn){raf=fn}
});
// The original code runs verbatim, including the initial gameLoop() call.
runInContext(code,raw);
const roots=runInContext('({player,platforms,movingPlatforms,enemies,keys})',raw);
function flatten(source,base='',result={}){
  for (const [name,val] of Object.entries(source)) {
    const path= Array.isArray(source) ? base+'['+name+']' : base?base+'.'+name:name;
    if(typeof val === 'object') flatten(val,path,result);
    else if(typeof val==='number'||typeof val==='boolean') result[path]=val;
  }
  return result;
}
const original=create();
const codes=['Space','ArrowLeft','ArrowRight'];
let prev=[],wrote=new Set(),nJump=0,nReset=0,seed=142883715;
const random=()=> (seed=seed*16807%2147483647)/2147483647;
for(let i=0;i<2400;i++){
  const pressed=i<30?[]:i<120?['Space']:i<160?['ArrowRight']:i<200?['ArrowLeft']:codes.filter(()=>random()>.63);
  for(const code of prev)if(!pressed.includes(code)) handlers.keyup({code});
  for(const code of pressed)if(!prev.includes(code))handlers.keydown({code});
  if(i)raf();
  const snap=original.step(pressed);
  assert.deepEqual(snap.state,flatten(roots),'state mismatch at '+i);
  assert.deepEqual(snap.rects,ctx.rects,'rectangle mismatch at '+i);
  assert.deepEqual(snap.texts,ctx.texts,'text mismatch at '+i);
  assert.equal(snap.writes.includes(50),pressed.includes('ArrowLeft'));
  assert.equal(snap.writes.includes(51),pressed.includes('ArrowRight'));
  assert.equal(snap.drawLines.length,snap.rects.length+snap.texts.length);
  if (snap.writes.includes(75)) nJump++;
  if (snap.writes.includes(82)) nReset++;
  for(const n of snap.writes)wrote.add(n);
  prev=pressed;
}
assert(nJump && nReset);
console.log({frames:2400,nJump,nReset,wrote:[...wrote].sort()});
const a=create(),b=create({c62_1:'<='});
for(let i=1;i<=20;i++){
  const x=a.step(),y=b.step();
  if(i<=9)assert.deepEqual(x.state,y.state);
  if(i===10){
    assert.equal(x.state['player.y'],420.5);
    assert.equal(y.state['player.y'],420);
    assert.equal(y.state['player.score'],20);
    console.log('F10',x.checks.find(c=>c.line===62),y.checks.find(c=>c.line===62));
  }
}
for(const s of sites){
  for (const val of s.options||[s.min,s.base,s.max]){
    const env=create({[s.id]:val});
    for(let frame=0;frame<100;frame++){
      const snap=env.step(frame<30?['Space','ArrowRight']:['ArrowLeft']);
      assert(Object.values(snap.state).every(x=>typeof x==='boolean'||Number.isFinite(x)));
    }
  }
}
for(const invalid of [{n16_1:'5'},{n16_1:Infinity},{n16_1:-4000},{c62_1:'alert(1)'},{unknown:0},JSON.parse('{"__proto__":"x"}')]){
  assert.throws(()=>create(invalid));
}
console.log('OK:',sites.length,'sites plus invalid injections');

// This fixture retains recordings and numeric expectations only: it is never
// supplied to the model as a question, example or answer.
const ref=JSON.parse(readFileSync(new URL('./recorded-input.json',import.meta.url),'utf8'));
assert.equal(ref.revision,'65d554e');
const base=trial(ref.landingInput,{},'actual');
const adjusted=trial(ref.landingInput,ref.landingChanges,'adjusted','experiment');
assert.deepEqual(base.frames[ref.observedFrame-1].state,ref.baseline);
assert.deepEqual(adjusted.frames[ref.observedFrame-1].state,ref.variant);
assert.equal(diff(base.frames,adjusted.frames,Object.keys(ref.baseline)).visual,ref.firstDrawDifference);
assert.equal(adjusted.metrics['player.score'],140);
assert.equal(base.metrics['player.score'],10);
assert.equal(base.metrics['player.y'],465.5);
assert.equal(adjusted.metrics['player.y'],420);
assert.equal(countTrace(base.frames)[69].write.count,1);
assert.equal(countTrace(adjusted.frames)[69].write.count,14);
assert(base.events.every(e=>e.origin==='original'&&e.runId==='actual'));
assert(adjusted.events.every(e=>e.origin==='experiment'&&e.runId==='adjusted'));
assert.deepEqual(base.events.filter(e=>e.kind==='input').map(e=>[e.time,e.value.code,e.value.type]),[
  [2,'ArrowRight','keydown'],[3,'ArrowRight','keyup']
]);
assert.equal(base.events.find(e=>e.kind==='condition'&&e.time===10&&e.line===62).value.result,false);
assert.equal(adjusted.events.find(e=>e.kind==='condition'&&e.time===10&&e.line===62).value.result,true);
const paint=trial(ref.landingInput,{k15_1:'orange'});
assert.equal(paint.events.find(e=>e.kind==='draw').value.color,'orange');
assert.equal(diff(base.frames,paint.frames,Object.keys(ref.baseline)).visual,1);
assert.deepEqual(paint.metrics,base.metrics);
const fast=trial(ref.platformInput,{n35_5:4});
const normal=trial(ref.platformInput);
assert.equal(normal.metrics['movingPlatforms[0].x'],272);
assert.equal(fast.metrics['movingPlatforms[0].x'],444);
assert.equal(fast.metrics['player.x'],140);
assert(fast.frames.every((f,i)=>normal.frames[i].state['player.x']===f.state['player.x']));
assert(fast.events.some(e=>e.kind==='write'&&e.value.field==='movingPlatforms[0].x'));

// Negative control: a single frame enters the same loop body five times. A
// forced branch is not evidence of five genuine collisions.
const forced=trial(ref.landingInput,{b60_1:'true'});
const counts=countTrace(forced.frames);
assert.equal(counts[69].write.count,110);
assert.equal(counts[69].write.frames,22);
assert.equal(counts[69].visit.frames,22);
assert.equal(counts[69].change.count,110);
assert.equal(counts[60].yes.count,110);
assert.equal(counts[68].write.count,110);
assert.equal(counts[68].change.count,22);
assert.equal(forced.metrics['player.score'],1100);
assert(forced.events.some(e=>e.kind==='condition'&&e.line===60&&!e.value.matched&&e.value.result));
assert.deepEqual(forced.events.filter(e=>e.kind==='write'&&e.line===69&&e.frame===1)
  .map(e=>[e.value.before,e.value.after]),[[0,10],[10,20],[20,30],[30,40],[40,50]]);
// Equal-value writes, skipped writes and unvisited branches are different.
const same=trial(ref.landingInput,{n69_1:0});
assert.equal(countTrace(same.frames)[69].write.count,1);
assert.equal(countTrace(same.frames)[69].change,undefined);
const skip=trial(ref.landingInput,{s69_1:'skip'});
assert.equal(countTrace(skip.frames)[69].visit.count,1);
assert.equal(countTrace(skip.frames)[69].write,undefined);
assert.equal(countTrace(skip.frames.slice(0,8))[69],undefined);
console.log('Recorded inputs reproduced: 22 and 86 frames. Color did not change landing metrics.');
console.log('Synthetic L69:',counts[69],'L68 writes:',counts[68].write.count,'changes:',counts[68].change.count);
