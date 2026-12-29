import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDaemon} from './daemon.mjs';
import {launch} from '../observe-page.mjs';

async function exercise(root,kind,prediction){
  const daemon=createDaemon(root),origin=await daemon.listen();
  try{
    const api=origin+'/api/v2/';
    const ws=await fetch(api+'workspace').then(r=>r.json());
    const featureId=ws.features[0].id;
    const graph=await fetch(api+'features/'+featureId+'/graph').then(r=>r.json());
    for(const node of graph.nodes){
      if(!node.expandables.includes('experiment'))continue;
      const {available}=await fetch(api+'nodes/'+node.id+'/expand?kind=experiment').then(r=>r.json());
      const option=available.find(o=>o.kind===kind);
      if(!option)continue;
      const run=await fetch(api+'experiments/run',{method:'POST',headers:{origin,'content-type':'application/json'},
        body:JSON.stringify({featureId,nodeId:node.id,optionId:option.id,prediction,confirmed:true})});
      const result=await run.json();
      assert.equal(run.status,200,JSON.stringify(result));
      assert.equal(result.prediction,prediction);
      assert.equal(result.version,ws.version);
      assert.equal(result.optionId,option.id);
      assert.equal(result.tier,'experiment');
      assert.ok(result.rows.some(r=>r.changed),result.summary);
      for(const row of result.rows)assert.equal(row.changed,row.baseline!==row.variant);
      return result;
    }
    assert.fail('未找到 '+kind+' 选项：'+JSON.stringify(graph));
  }finally{await daemon.close()}
}

test('HTTP 服务仅对指定输入边界比较真实退出码',{timeout:60000},async t=>{
  if(spawnSync('gcc',['--version'],{windowsHide:true}).status!==0)return t.skip('GCC unavailable');
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-boundary-'));
  writeFileSync(join(tmp.path,'main.c'),[
    '#include <stdio.h>','int main(){','  int n;','  scanf("%d",&n);',
    '  if (n >= 10) return 2;','  return 0;','}'
  ].join('\n'));
  assert.equal((await exercise(tmp.path,'input-boundary','same')).verdict,'conflict');
});

test('HTTP 服务从索引取得可执行的存储和网络实验，实际运行隔离观察',{timeout:90000},async t=>{
  try{await (await launch()).close()}catch(e){return t.skip(e.message)}
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-actions-'));
  writeFileSync(join(tmp.path,'index.html'),'<button id="save">Save</button><p>Initial</p><script src="main.js"></script>');
  const write=body=>writeFileSync(join(tmp.path,'main.js'),"const view=document.querySelector('p');\n"+body);
  write("if(localStorage.getItem('mode')) view.textContent='Saved';\n"+
    "document.querySelector('#save').onclick=()=>{localStorage.setItem('mode','private');view.textContent='Saved'};");
  assert.equal((await exercise(tmp.path,'storage','change')).verdict,'supported');
  write("document.querySelector('#save').onclick=async()=>{const r=await fetch('/tasks');view.textContent=String(r.status)};");
  assert.equal((await exercise(tmp.path,'network-mock','same')).verdict,'conflict');
});
