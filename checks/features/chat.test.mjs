import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {askScope,scopePayload} from '../../studio/features/chat.js';
import {answerScope,featureChat} from '../../core/feature-chat.mjs';
import {localJob} from '../../core/local-jobs.mjs';

const source=f=>readFileSync(new URL('../../studio/reading/'+f,import.meta.url),'utf8');
const project={id:'reading',name:'拾页',version:'a',sources:{
  'main.js':source('main.js'),'lib/storage.js':source('lib/storage.js'),'unrelated.js':'console.log("outside")'
}};
const input={project,scope:'记录进度 / 本地写入',question:'那么写入条件是什么？',
  history:[{question:'和上次一样吗？',answer:'旧版结果',version:'old'},
    {question:'在哪里保存？',answer:'浏览器本地。'}],
  items:[{file:'main.js',start:20,end:21},{file:'lib/storage.js',start:4,end:6}]};
const codeReply={basis:'source',answer:'只有新增页数为正时才调用保存。'};

test('目录中未运行也可连续追问，答案能回到选中的调用处和实现',async t=>{
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'/api/studio/features/ask');
    const output=await answerScope(JSON.parse(init.body),undefined,async prompt=>{
      const data=JSON.parse(prompt.split('\n').at(-1));
      assert.deepEqual(data.history,input.history.slice(1));
      assert.equal(data.scope,input.scope);
      assert.equal(data.evidence,'');
      assert.doesNotMatch(prompt,/outside|旧版结果|localStorage.getItem|button.disabled/);
      const citations=['if (increment > 0)','localStorage.setItem'].map(str=>data.snippets.find(s=>s.code.includes(str)).id);
      return {...codeReply,citations};
    });
    return Response.json(output);
  });
  const answer=await askScope(input);
  assert.equal(answer.answer,codeReply.answer);
  assert.deepEqual(answer.refs,[{file:'main.js',line:21},{file:'lib/storage.js',line:5}]);
});

test('脱敏在发送之前完成；敏感文件和上下文中多余字段不能进入提示',async()=>{
  const files={'a.js':"const password = 'hiddenSource';\ndoTask();",'.env.local':'hiddenEnv','../tmp.js':'hiddenParent'};
  const data=scopePayload({...input,project:{sources:files},items:Object.keys(files).map(file=>({file,start:1,end:2})),
    question:'密码="hiddenInput" 这个操作做了什么？',evidence:'Bearer hiddenAccess',
    history:[{question:'linxia',answer:'sk-hiddenApiKeyLong'}]});
  assert.doesNotMatch(JSON.stringify(data),/hidden|linxia/);
  assert.deepEqual(data.snippets,[{file:'a.js',line:2,code:'doTask();'}]);
  await answerScope({...data,irrelevant:'ignored'},undefined,async prompt=>{
    assert.doesNotMatch(prompt,/ignored|hidden/);
    return {...codeReply,citations:['S1']};
  });
  const invalid={...data,snippets:[{file:'.env',line:1,code:'private material'}]};
  await assert.rejects(answerScope(invalid,undefined,()=>assert.fail('不应调用模型')),/位置无效/);
});

test('C/C++ 数组和直接初始化不暴露凭据，仍能引用非字面量比较和指针写入',async()=>{
  const sources={
    'auth.c':'const char password[] = "hiddenArray";\nchar api_key[24] = {"hiddenKey"};\n*out = value;',
    'parse.cpp':'std::string token{"hiddenToken"};\nstd::string secret("hiddenSecret");\nif (token == "hiddenValue") return;\nif (token == EOF) break;'
  };
  const data=scopePayload({project:{sources},scope:'解析',question:'什么时候停止？',
    items:Object.keys(sources).map(file=>({file,start:1,end:4}))});
  assert.deepEqual(data.snippets,[
    {file:'auth.c',line:3,code:'*out = value;'},
    {file:'parse.cpp',line:4,code:'if (token == EOF) break;'}
  ]);
  const result=await answerScope(data,undefined,async prompt=>{
    assert.doesNotMatch(prompt,/hidden/);
    return {...codeReply,citations:['S2']};
  });
  assert.deepEqual(result.refs,[{file:'parse.cpp',line:4}]);
  const invalid={...data,snippets:[{file:'auth.c',line:1,code:sources['auth.c'].split('\n')[0]}]};
  await assert.rejects(answerScope(invalid,undefined,()=>assert.fail('不应调用模型')),/位置无效/);
});

test('拒绝凭空生成的引用及缺少实测时的执行结论',async()=>{
  const wire={目录:[['保存','main.js:30']],当前操作:null,测试:[]};
  const data=scopePayload({...input,evidence:JSON.stringify(wire)});
  assert.match(data.directory,/保存/);
  assert.equal(data.evidence,'');
  for(const reply of [
    {...codeReply,citations:['S1','foreign.js:9']},{...codeReply,citations:[]},
    {...codeReply,basis:'evidence',citations:['S1']}
  ]){
    const result=await answerScope(data,undefined,async()=>reply);
    assert.deepEqual(result.refs,[]);
    assert.match(result.answer,/无法核对/);
  }
  const answer='该副本中记录到一次写入。';
  const actual=scopePayload({...input,evidence:JSON.stringify({...wire,测试:[{writes:1}]})});
  assert.match(actual.evidence,/"writes":1/);
  const allowed=await answerScope(actual,undefined,async()=>({answer,basis:'evidence',citations:[]}));
  assert.equal(allowed.answer,answer);
});

test('请求进行中源码变化时不接受已失效的引用',async t=>{
  const copy=structuredClone(input);
  t.mock.method(globalThis,'fetch',async()=>{
    copy.project.sources['main.js']='// changed';
    return Response.json({answer:'旧版结论',refs:[{file:'main.js',line:21}]});
  });
  await assert.rejects(askScope(copy),/当前源码不符/);
});

test('排队中的追问断连时立即释放请求，排到时不会启动模型',async()=>{
  const hold=Promise.withResolvers();
  const blocked=localJob(()=>hold.promise);
  const req=Readable.from([JSON.stringify(scopePayload(input))]);
  const res=new EventEmitter();
  res.once=function(name,listener){
    const out=superOnce.call(this,name,listener);
    queueMicrotask(()=>{res.destroyed=true;res.emit('close')});
    return out;
  };
  const superOnce=EventEmitter.prototype.once;
  try{
    await featureChat(req,res,()=>assert.fail('不能向已关闭的连接返回消息'));
  }finally{
    hold.resolve();await blocked;
  }
  await localJob(()=>{});
});
