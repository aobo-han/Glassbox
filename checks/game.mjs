import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {record, count, judge} from '../core/evidence.mjs';
import {trial, source} from '../lab/adapter.js';
import {diff} from '../lab/replay.js';

// The assertions and predictions below are test fixtures, never model inputs.
const ref = JSON.parse(readFileSync(new URL('../lab/recorded-input.json',import.meta.url),'utf8'));
const sources = {'game.js':source.split(/\r?\n/)};
const landing = ref.landingInput;
const score = r => r.at(69);
function compare(id,tape,changes,metric,read,expected,verdict,check){
  const operationId='jumpinggame:'+id;
  function collect(origin,mods){
    const runId=operationId+':'+origin;
    const {frames,events,metrics}=trial(tape,mods,runId,origin);
    const r=record({project:'jumpinggame',version:ref.revision,operationId,runId,
      parentRun:origin==='original'?null:operationId+':original',
      action:'跳跃游戏按键记录',origin,unit:'frame',points:events,sources});
    assert.equal(r.events.length,events.length);
    assert(r.events.every((e,i)=>e.seq===i+1&&e.origin===origin&&e.runId===runId));
    return {frames,metrics,events:r.events,at:line=>count(r.events,'game.js',line)};
  }
  // Reconstruct the original input stream independently of both trial copies.
  const a=collect('original',{}),b=collect('baseline',{}),v=collect('variant',changes);
  if(tape===landing)assert.deepEqual(a.metrics,ref.baseline);
  assert.deepEqual(a.frames,b.frames);
  const original=read(a),baseline=read(b),variant=read(v);
  const result=judge({metric,original,baseline,variant,expected});
  assert.equal(result.verdict,verdict,JSON.stringify({original,baseline,variant,expected,result}));
  return {预期:{指标:metric,预测:expected,判定:verdict},
    实测:{原记录:original,基准:baseline,实验:variant,判定:result.verdict,...check(a,v)}};
}

export const cases=[
  {id:'E1',group:'有效',name:'脚底贴边也承认站稳，比较落地及重复计分',run:()=>
    compare('E1',landing,ref.landingChanges,'player.grounded',r=>r.metrics['player.grounded'],true,'支持',(a,v)=>{
      assert.deepEqual(v.metrics,ref.variant);
      const first=diff(a.frames,v.frames,Object.keys(ref.baseline)).visual;
      assert.equal(first,10);
      assert.equal(score(a).writes,1);
      assert.equal(score(v).writes,14);
      const decision=r=>r.events.find(e=>e.time===10&&e.line===62&&e.kind==='condition').value;
      assert.deepEqual([decision(a).result,decision(v).result],[false,true]);
      return {首次绘制差异帧:first,第69行写入:[score(a).writes,score(v).writes],末帧分数:[a.metrics['player.score'],v.metrics['player.score']]};
    })},
  {id:'E2',group:'有效',name:'平台速度翻倍，玩家每一帧的横坐标保持不变',run:()=>
    compare('E2',ref.platformInput,{n35_5:4},'movingPlatforms[0].x',r=>r.metrics['movingPlatforms[0].x'],444,'支持',(a,v)=>{
      assert.equal(a.metrics['movingPlatforms[0].x'],272);
      assert.equal(v.at(87).writes,86);
      assert(v.frames.every((f,i)=>f.state['player.x']===a.frames[i].state['player.x']));
      return {平台写入:v.at(87).writes,玩家横坐标一致帧数:v.frames.length};
    })},
  {id:'N1',group:'无关或无效果',name:'只改颜色，不能用画面差异证明站稳',run:()=>
    compare('N1',landing,{k15_1:'orange'},'player.grounded',r=>r.metrics['player.grounded'],true,'冲突',(a,v)=>{
      const d=diff(a.frames,v.frames,['player.grounded','player.y','player.score']);
      assert.equal(d.visual,1);
      assert.deepEqual(d.changed,{});
      assert.deepEqual(score(a),score(v));
      return {首次绘制差异帧:d.visual,落地指标变化数:Object.keys(d.changed).length};
    })},
  {id:'N2',group:'无关或无效果',name:'加零：分数没有改变，仍执行一次写入',run:()=>
    compare('N2',landing,{n69_1:0},'L69.writes',r=>score(r).writes,0,'冲突',(_,v)=>{
      assert.equal(score(v).writes,1);
      assert.equal(score(v).changes,0);
      assert.equal(v.metrics['player.score'],0);
      return {第69行:score(v)};
    })},
  {id:'N3',group:'无关或无效果',name:'跳过赋值：没有写入，不代表没到达该位置',run:()=>
    compare('N3',landing,{s69_1:'skip'},'L69.reaches',r=>score(r).reaches,0,'冲突',(_,v)=>{
      assert.deepEqual(score(v),{reaches:1,passed:0,writes:0,frames:0,changes:0});
      assert.equal(v.metrics['player.score'],0);
      return {第69行:score(v)};
    })},
  {id:'U1',group:'缺证据或错误前提',name:'压力条件：22 帧不等于写入 22 次',run:()=>
    compare('U1',landing,{b60_1:'true'},'L69.writes',r=>score(r).writes,22,'冲突',(_,v)=>{
      const standing=v.at(68),branch=v.at(60);
      assert.equal(branch.passed,110);
      assert.equal(score(v).writes,110);
      assert.equal(score(v).frames,22);
      assert.equal(score(v).changes,110);
      assert.equal(standing.writes,110);
      assert.equal(standing.changes,22);
      assert(v.events.some(e=>e.kind==='condition'&&e.line===60&&e.value.result&&!e.value.matched));
      return {强制分支成立次数:branch.passed,第69行:score(v),第68行:standing};
    })}
];
