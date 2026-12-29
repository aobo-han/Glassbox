import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {networkTrial} from './network-trial.mjs';

const action={entry:'index.html',file:'main.js',line:1,label:'保存'};
const project=script=>({sources:{
  'index.html':'<!doctype html><button>保存</button><p>初始值</p><script src="main.js"></script>',
  'main.js':script
}});

test('隔离网络实验仅改变点击后的首条响应状态，真实服务零请求，报告不含隐私',async t=>{
  let hits=0;
  const service=createServer((req,res)=>{hits++;res.end()});
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  t.after(()=>service.close());
  const source=project([
    'const view=document.querySelector("p");',
    'fetch("http://127.0.0.1:'+service.address().port+'/preload").then(r=>view.innerText="private-"+r.status);',
    'document.querySelector("button").onclick=async()=>{',
    '  const [first,second]=await Promise.all([',
    '    fetch("/submit?token=secret",{method:"POST",body:"private-data"}),',
    '    fetch("/check")]);',
    '  if(second.status===200)view.innerText="private-"+first.status;',
    '};'
  ].join('\n'));
  let result;
  try{result=await networkTrial('.',source,action,t.signal)}
  catch(e){if(e.message.startsWith('无法启动浏览器'))return t.skip(e.message);throw e}
  assert.equal(hits,0);
  assert.equal(result.different,true,result.summary);
  assert.equal(result.rows[0].changed,true);
  assert.equal(result.rows[1].changed,false);
  assert.doesNotMatch(JSON.stringify(result),/127\.0\.0\.1|submit|private|secret|token/);

  const equal=project('document.querySelector("button").onclick=()=>{const r=new XMLHttpRequest(); r.open("GET","/same"); r.send()}');
  assert.equal((await networkTrial('.',equal,action,t.signal)).different,false);
  const noRequest=project('document.querySelector("button").onclick=()=>document.body.textContent="done";');
  assert.equal((await networkTrial('.',noRequest,action,t.signal)).different,null);
  const unstable=project('document.querySelector("button").onclick=()=>fetch("/unstable?"+Math.random());');
  assert.equal((await networkTrial('.',unstable,action,t.signal)).different,null);
});
