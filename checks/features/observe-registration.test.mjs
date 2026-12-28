import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createFlow} from '../../core/observe-flow.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

test('连续观察可注册、复用临时账户，按唯一标题对比刷新前后的复选框，且不回显输入',async t=>{
  const python=process.env.GLASSBOX_PYTHON;
  if(!python||spawnSync(python,['-I','-c','import fastapi'],{windowsHide:true,timeout:15000}).status!==0){
    return t.skip('请设置 GLASSBOX_PYTHON 指向安装了 FastAPI 的 Python。');
  }
  for(const key of ['GLASSBOX_DATABASE','GLASSBOX_FLOW_ENV','GLASSBOX_LOGIN','GLASSBOX_PASSWORD','GLASSBOX_WEB_ENTRY']){
    const saved=process.env[key];
    t.after(()=>{if(saved===undefined)delete process.env[key];else process.env[key]=saved});
    delete process.env[key];
  }
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox form '));
  writeFileSync(join(tmp.path,'main.py'),'from fastapi import FastAPI\napp = FastAPI()\n');
  writeFileSync(join(tmp.path,'index.html'),`<!doctype html><meta charset="utf-8">
<form><input required><input type=email required><input type=password required minlength=8>
<button type=button>显示</button><input type=password required><button>注册</button></form>
<script>
function render(){
  document.body.innerHTML='<div><input type=checkbox><div><h3></h3></div></div><button>复制</button><button>清除缓存</button>';
  document.querySelector('h3').textContent=localStorage.title;
  const box=document.querySelector('input');
  box.checked=localStorage.mark==='yes';
  box.onchange=()=>localStorage.mark=box.checked?'yes':'no';
  document.querySelector('button').onclick=()=>document.body.append(box.parentElement.cloneNode(true));
  document.querySelector('button:last-of-type').onclick=()=>localStorage.removeItem('mark');
}
if(localStorage.title)render();
else document.forms[0].onsubmit=e=>{
  e.preventDefault();
  const [name,email,pass,confirm]=document.querySelectorAll('input');
  if(pass.value!==confirm.value||!email.value.endsWith('@example.invalid'))return;
  document.body.innerHTML='<form><input type=email><input type=password><button></button></form>';
  document.querySelector('button').textContent=[name.value,email.value,pass.value].join(' ');
  document.forms[0].onsubmit=event=>{
    event.preventDefault();
    const [account,password]=document.querySelectorAll('input');
    if(account.value!==email.value||password.value!==pass.value)return;
    document.body.innerHTML='<button>背景操作</button><div style="position:fixed;inset:0"><form><label>标题<input></label><select name="类型"><option>普通</option><option>特别</option></select><button type="button">保存</button></form></div>';
    document.querySelector('form button').onclick=()=>{
      if(document.querySelector('select').value!=='特别')return;
      localStorage.title=document.querySelector('input').value;
      render();
    };
  };
};
</script>`);
  const flow=createFlow(tmp.path,{project:readWorkspace(tmp.path)});
  try{
    let view=await flow.step();
    const choose=async(label,value)=>{
      const action=view.actions.find(a=>a.label===label);
      assert.ok(action,'找不到'+label);
      view=await flow.step({id:action.id,value});
    };
    await choose('注册临时账户');
    assert.ok(view.actions.some(a=>a.label==='*** *** ***'));
    await choose('使用临时账户登录');
    assert.ok(!view.actions.some(a=>a.label==='背景操作'));
    await choose('类型 · 特别');
    const title='Private title  '.repeat(5);
    await choose('标题',title);
    await choose('保存');
    await choose('勾选 · ***');
    assert.match(view.result.text,/checked=false → true/);
    await choose('刷新页面');
    assert.match(view.result.text,/刷新后复选框「\*\*\*」状态一致 · checked=true/);
    await choose('清除缓存');
    await choose('刷新页面');
    assert.match(view.result.text,/刷新后复选框「\*\*\*」状态已改变 · checked=false/);
    await choose('复制');
    await choose('勾选 · ***');
    assert.match(view.result.text,/无法唯一匹配/);
    assert.doesNotMatch(JSON.stringify(view),/Private title|example\.invalid|Ax9!|Observer/);
  }finally{await flow.close()}
});
