import assert from 'node:assert/strict';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {observeBrowser} from '../../core/observe-browser.mjs';
import {createExplorer} from '../../core/explorer.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

async function compare(t,source,storage='localStorage'){
  using temp=mkdtempDisposableSync(join(tmpdir(),'Glassbox 刷新对照 '));
  const dir=temp.path;
  writeFileSync(join(dir,'index.html'),'<meta charset="utf-8"><button id="mark">记住偏好</button>'+
    '<h1>默认</h1><script src="view.js"></script>');
  writeFileSync(join(dir,'view.js'),source);
  const project=readWorkspace(dir);
  const {action}=createExplorer(project).search('记住偏好')[0];
  assert.equal(action.label,'记住偏好');
  try{
    const result=await observeBrowser(dir,project.version,action,undefined,'reload',{storage,key:'mode'});
    assert.equal(readWorkspace(dir).version,project.version);
    assert.equal(result.experiment.kind,'reload');
    assert.equal(result.experiment.storage,storage);
    assert.equal(result.experiment.key,'mode');
    return result;
  }catch(error){
    if(!error.message.startsWith('无法启动浏览器。'))throw error;
    t.skip(error.message);
  }
}

test('刷新对照只移除选定的键，已经存在的键更新后也能核对；报告不包含存储值',async t=>{
  const result=await compare(t,`
    const heading=document.querySelector('h1');
    if(localStorage.getItem('mode')==='private-value-921')
      heading.textContent='已恢复';
    if(!localStorage.getItem('mode'))localStorage.setItem('mode','initial');
    document.querySelector('#mark').onclick=()=>{
      localStorage.setItem('mode','private-value-921');
      heading.textContent='已恢复';
    };
  `);
  if(!result)return;
  assert.equal(result.experiment.verdict,'different',result.text);
  assert.ok(result.experiment.removed&&result.experiment.retained&&result.experiment.updated);
  assert.ok(result.experiment.changes.includes('文字'));
  assert.match(result.text,/A 保留该键：与点击后相同.*B 只移除该键：回到点击前/);
  assert.ok(result.sites.some(site=>site.file==='view.js'&&site.line===8));
  assert.doesNotMatch(JSON.stringify(result),/private-value-921|initial/);
});

test('同名 sessionStorage、其他键保持原样；项数变化不能证明页面变化',async t=>{
  const result=await compare(t,`
    if(sessionStorage.getItem('mode')&&localStorage.getItem('keep'))
      document.querySelector('h1').textContent='来自其他状态';
    document.querySelector('#mark').onclick=()=>{
      localStorage.setItem('mode','only-this-key');
      sessionStorage.setItem('mode','do-not-remove');
      localStorage.setItem('keep','another-value');
    };
  `);
  if(!result)return;
  assert.equal(result.experiment.verdict,'same',result.text);
  assert.ok(result.experiment.removed&&result.experiment.updated);
  assert.deepEqual(result.experiment.changes,[]);
  assert.doesNotMatch(JSON.stringify(result),/only-this-key|do-not-remove|another-value/);
});

test('同一标签页刷新时可对照 sessionStorage 触发的颜色变化',async t=>{
  const result=await compare(t,`
    if(sessionStorage.getItem('mode'))document.body.style.backgroundColor='black';
    document.querySelector('#mark').onclick=()=>sessionStorage.setItem('mode','night');
  `,'sessionStorage');
  if(!result)return;
  assert.equal(result.experiment.verdict,'different',result.text);
  assert.deepEqual(result.experiment.changes,['颜色']);
});

test('按钮只写入原值时，即使移除后页面不同也不归因于这次操作',async t=>{
  const result=await compare(t,`
    if(sessionStorage.getItem('marker')&&!localStorage.getItem('mode'))
      document.querySelector('h1').textContent='已重置';
    localStorage.setItem('mode','default');
    document.querySelector('#mark').onclick=()=>{
      sessionStorage.setItem('marker','1');
      localStorage.setItem('mode','default');
    };
  `);
  if(!result)return;
  assert.equal(result.experiment.verdict,'inconclusive',result.text);
  assert.equal(result.experiment.updated,false);
  assert.match(result.text,/未观察到该键被新增或更新/);
});

test('刷新后报错不能算两组相同或不同，点击阶段的实测仍可读',async t=>{
  const result=await compare(t,`
    if(localStorage.getItem('mode'))throw Error('private-exception');
    document.querySelector('#mark').onclick=()=>{
      localStorage.setItem('mode','1');
      document.querySelector('h1').textContent='更新成功';
    };
  `);
  if(!result)return;
  assert.equal(result.experiment.verdict,'inconclusive',result.text);
  assert.match(result.text,/证据不足.*页面出现错误[\s\S]*更新成功/);
  assert.doesNotMatch(JSON.stringify(result),/private-exception/);
});

test('只在刷新时生成随机文案，同组无法复现时拒绝解释差异',async t=>{
  const result=await compare(t,`
    if(performance.getEntriesByType('navigation')[0].type==='reload')
      document.querySelector('h1').textContent=crypto.randomUUID();
    document.querySelector('#mark').onclick=()=>localStorage.setItem('mode','night');
  `);
  if(!result)return;
  assert.equal(result.experiment.verdict,'inconclusive',result.text);
  assert.match(result.text,/同组刷新后的页面不能稳定复现/);
});

test('原版和带观察点的副本起点不同，即使项数、最终输出相同也不给路径或结论',async t=>{
  const result=await compare(t,`
    localStorage.setItem('mode',typeof globalThis.__gbBegin);
    document.querySelector('#mark').onclick=()=>localStorage.setItem('mode','night');
  `);
  if(!result)return;
  assert.equal(result.experiment.verdict,'inconclusive',result.text);
  assert.match(result.text,/点击前的页面或存储不一致/);
  assert.deepEqual(result.sites,[]);
  assert.deepEqual(result.others,[]);
});

test('刷新对照要求完整的目标和受支持的存储类型，不能退回清空存储或点击',async()=>{
  for(const target of [undefined,{}, {storage:'cookie',key:'mode'},{storage:'localStorage'}]){
    await assert.rejects(observeBrowser('',null,null,undefined,'reload',target),/指定一个存储键/);
  }
});
