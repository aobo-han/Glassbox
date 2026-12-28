import test from 'node:test';
import assert from 'node:assert/strict';
import {requestContext} from '../../studio/investigation.js';
import {investigation} from '../../core/investigation.mjs';
import {relatedUpdates} from '../../studio/sites.js';

const file='studio/example.js';
const project={id:'self',version:'v1',sources:{[file]:[
  'function select(n){ label.textContent = n }',
  'step.onclick = () => select(3);',
  'next.onclick = () => select(current+1);',
  ''
].join('\n')}};
const site=line=>({file,line});
const click=(id,via)=>({id,projectId:'self',version:'v1',action:'gesture',title:id,chat:[],
  steps:[{title:'更新位置',kind:'dom',...site(1),via,values:{区域:'标题'}}]});
const ask=(a,b)=>requestContext(project,a,0,'结果一样，经过的代码也一样吗？',null,[a,b]);

test('只比较同版真实点击；同一按钮改两处、只在副本写入或缺帧时，不虚构共用路径',()=>{
  const make=id=>{
    const r=click(id,[site(2)]);
    r.steps[0].values.属性='textContent';
    return r;
  };
  const current=make('当前'),other=make('另一次'),twice=make('多次写入'),miss=make('其他区域');
  other.steps[0].via=[];
  twice.steps.push({...twice.steps[0],via:[site(3)]});
  miss.steps[0].values.区域='底栏';
  miss.results=[{steps:current.steps}];
  const records=[current,miss,other,twice,twice,{...make('旧版'),version:'v0'},
    {...make('演示'),action:'storage'}].map(run=>({project,run}));
  records.push({project:{...project,version:'v0'},run:make('旧快照')});
  const pairs=relatedUpdates(project,current,records);
  assert.equal(pairs.length,3);
  assert.equal(pairs.find(p=>p.other===miss).common.length,0);
  assert.equal(pairs.find(p=>p.other===other).common[0].route,null);
  const shared=pairs.find(p=>p.other===twice).common;
  assert.equal(shared.length,1);
  assert.equal(shared[0].right.length,2);
  assert.equal(shared[0].route,null);
});

test('追问能区分同一写入的两个入口，关联操作不充当本次实测',()=>{
  const input=ask(click('点第三步',[site(2)]),click('下一步',[site(3)]));
  const ctx=investigation(input);
  ctx.execute([{tool:'lines',arg:file+':1-3'}],1);
  const [writer,entry,other]=ctx.packet.code;
  assert.deepEqual(entry.observedSteps,[]);
  ctx.execute([{tool:'steps',arg:'E1'},{tool:'compare',arg:'A1'}],2);
  assert.match(ctx.log.at(-1).detail,/写入位置.*相同.*调用位置不同/);
  assert.deepEqual(ctx.packet.events.map(e=>[e.id,e.line,e.via]),[['E1',1,[site(2)]],['A1E1',1,[site(3)]]]);
  assert.deepEqual(ctx.refs.get('A1E1').via,[site(3)]);
  assert.deepEqual(writer.observedSteps,['E1']);
  assert.equal(writer.callerFor,undefined);
  assert.deepEqual(entry.observedSteps,['E1']);
  assert.deepEqual(entry.callerFor,['E1']);
  assert.equal(ctx.refs.get(entry.id).caller,true);
  assert.deepEqual(other.observedSteps,[]);
  assert.equal(ctx.refs.get(other.id).observed,false);
});

test('前后端均限制调用位置，缺帧不能当作实际分支差异',()=>{
  const data=ask(click('点第三步',[{...site(2),value:'PRIVATE'},site(4),site(3)]),click('下一步',[]));
  assert.deepEqual(data.run.steps[0].via,[site(2)]);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE/);
  data.run.steps[0].via.push({file:'../missing.js',line:1},site(3));
  data.related[0].steps[0].via=Array(6).fill({...site(2),snapshot:'PRIVATE'});
  const ctx=investigation(data);
  ctx.execute([{tool:'compare',arg:'A1'}],1);
  assert.deepEqual(ctx.refs.get('E1').via,[site(2)]);
  assert.deepEqual(ctx.refs.get('A1E1').via,Array(5).fill(site(2)));
  assert.doesNotMatch(JSON.stringify(ctx.packet),/PRIVATE|missing\.js/);
  assert.match(ctx.log[0].detail,/记录不齐/);
  for(const patch of [{version:undefined},{action:'storage'},{projectId:undefined}]){
    const changed=investigation({...data,run:{...data.run,...patch}});
    changed.execute([{tool:'steps',arg:'*'}],1);
    assert.equal(changed.refs.get('E1').via,undefined);
  }
});
