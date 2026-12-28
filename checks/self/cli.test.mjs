import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';

// Exercise the same command an external client can invoke from another directory.
const cli=fileURLToPath(new URL('../../cli.mjs',import.meta.url));
const exec=promisify(execFile);
const invoke=(...args)=>exec(process.execPath,[cli,'self',...args],{
  windowsHide:true,cwd:new URL('./',import.meta.url),timeout:30000
});
const json=async(...args)=>JSON.parse((await invoke(...args,'--json')).stdout);

test('命令行区分静态检索和实测，结果不包含整个项目源码',async()=>{
  const menu=await json();
  assert.ok(menu.actions.some(a=>a.id==='contrast'));
  const search=await json('find','contrast');
  assert.equal(search.kind,'source');
  assert.ok(search.matches.some(m=>m.file==='core/experiments.mjs'&&/function contrast\(/.test(m.text)));
  const trace=await json('contrast');
  assert.equal(trace.kind,'trace');
  assert.ok(trace.steps.length>1&&trace.summary);
  for(const data of [menu,search,trace]){
    assert.equal(data.version,menu.version);
    assert.ok(!('sources' in data));
  }
  for(const {file,line} of trace.steps){
    const source=readFileSync(new URL('../../'+file,import.meta.url),'utf8');
    assert.ok(source.split('\n')[line-1]?.trim(),file+':'+line);
  }
});

test('相反的命令行预测改变判定，不改变实测值',async()=>{
  const compare=expected=>json('prediction','--try','reverse','--predict',expected);
  const a=await compare('same'),b=await compare('change');
  assert.equal(a.kind,'comparison');
  assert.equal(a.expected,'same');
  assert.equal(b.expected,'change');
  assert.deepEqual([a.before,a.after],[b.before,b.after]);
  assert.deepEqual(new Set([a.verdict,b.verdict]),new Set(['支持','冲突']));
});

test('无效动作、缺失预测、未知条件和混用检索不能退回到执行默认动作',async()=>{
  for(const args of [['not-an-action'],['contrast','--try','empty'],
    ['contrast','--try','not-an-option','--predict','same'],
    ['find','decide','--try','reverse','--predict','change']]){
    await assert.rejects(json(...args),error=>error.code===1&&error.stdout===''&&!!JSON.parse(error.stderr).error);
  }
});
