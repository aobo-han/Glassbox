import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {verificationPlan,verifyProject} from '../../core/explore-actions.mjs';
import {createExplorer} from '../../core/explorer.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

// Only a page and an external script. No package, tests or Glassbox hooks.
function site(root,port,other='打开设置'){
  writeFileSync(join(root,'index.html'),[
    '<!doctype html><meta charset="utf-8">',
    '<button id="show">显示详情</button>',
    '<button id="other">'+other+'</button>',
    '<p id="message">暂无详情</p>',
    '<script src="./page.js"></script>'
  ].join('\n'));
  writeFileSync(join(root,'page.js'),[
    'let visits=0;',
    'function showDetails(){',
    "  document.querySelector('#message').textContent='第'+(++visits)+'条详情已展开';",
    "  fetch('http://127.0.0.1:"+port+"/event',{mode:'no-cors'}).catch(()=>{});",
    '}',
    'function openSettings(){',
    "  document.querySelector('#message').textContent='设置已打开';",
    '}',
    "document.querySelector('#show').addEventListener('click',showDetails);",
    "document.querySelector('#other').addEventListener('click',openSettings);"
  ].join('\n'));
  const ex=createExplorer(readWorkspace(root));
  const {id}=ex.search('显示详情')[0];
  assert.equal(verificationPlan(ex,id).kind,'browser');
  return {ex,id};
}

function unavailable(t,error){
  if(!error.message.startsWith('无法启动浏览器。请安装'))throw error;
  t.skip(error.message);
}

test('无测试的页面：实际点击后只显示经过的源码与页面变化，页面请求不能到达本机服务',async t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox 无测试 '));
  let hits=0;
  const server=createServer((req,res)=>{hits++;res.end()});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const {ex,id}=site(tmp.path,server.address().port);
  let result;
  try{result=await verifyProject(tmp.path,ex,{id})}
  catch(e){return unavailable(t,e)}
  assert.equal(hits,0);
  assert.match(result.text,/第1条详情已展开/);
  assert.match(result.text,/GET/,'The page must actually attempt a request.');
  const lines=result.sites.filter(s=>s.file==='page.js').map(s=>s.line);
  assert.ok(lines.includes(2)&&lines.includes(3),'Missing the executed handler or assignment.');
  assert.ok(!lines.includes(6)&&!lines.includes(7),'Unrelated handler marked executed.');
  assert.doesNotMatch(JSON.stringify(result),/openSettings|设置已打开/);
  assert.equal(readWorkspace(tmp.path).version,ex.project.version);
});

test('同名可见按钮没有唯一目标时拒绝猜测',async t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox ambiguity '));
  const {ex,id}=site(tmp.path,0,'显示详情');
  try{await verifyProject(tmp.path,ex,{id})}
  catch(e){
    if(/多个/.test(e.message))return;
    return unavailable(t,e);
  }
  assert.fail('点击了无法唯一定位的按钮。');
});

test('匿名点击处理器与表达式体里的 DOM 更新都在主路径，不被归到普通遍历回调',async t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox dom '));
  writeFileSync(join(tmp.path,'index.html'),'<button id="more">更多</button><script src="main.js"></script>');
  writeFileSync(join(tmp.path,'main.js'),[
    'const more=document.getElementById("more");',
    'more.addEventListener("click",()=>more.classList.toggle("expanded"));'
  ].join('\n'));
  const ex=createExplorer(readWorkspace(tmp.path));
  try{
    const result=await verifyProject(tmp.path,ex,{id:ex.search('更多')[0].id});
    assert.equal(result.sites[0].line,2);
    assert.match(result.sites[1].label,/classList.toggle/);
  }catch(e){return unavailable(t,e)}
});

test('在启动前取消观察，不会尝试运行项目',async()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'glassbox cancelled '));
  const {ex,id}=site(tmp.path,0);
  await assert.rejects(verifyProject(tmp.path,ex,{id,signal:AbortSignal.abort()}),{name:'AbortError'});
});
