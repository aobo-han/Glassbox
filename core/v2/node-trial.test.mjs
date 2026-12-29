import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readWorkspace} from '../workspace.mjs';
import {nodeTrial} from './node-trial.mjs';

const temporary=()=>mkdtempDisposableSync(join(tmpdir(),'glassbox-node-check-'));
const state=root=>({root,project:readWorkspace(root)});

test('仅还原指定 Git hunk，使用同一组用例，两个副本写入互不影响',async()=>{
  using tmp=temporary();
  const root=tmp.path,save=(name,text)=>writeFileSync(join(root,name),text);
  mkdirSync(join(root,'lib'));
  save('lib/package.json','{"type":"module","scripts":{"test":"never"}}');
  save('lib/count.js','export const delta=2;\nexport const keep=5;\n');
  save('.env','not copied');
  save('unused.test.mjs',"import test from 'node:test'; throw Error('must not run');");
  save('count.test.mjs',[
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import {readFileSync,writeFileSync,existsSync} from 'node:fs';",
    "import {delta,keep} from './lib/count.js';",
    "test('isolated',()=>{",
    "  assert.deepEqual(JSON.parse(readFileSync('lib/package.json','utf8')),{type:'module'});",
    "  assert.equal(existsSync('.env'),false);",
    "  writeFileSync('ran','yes',{flag:'wx'});",
    "  assert.equal(keep,5);",
    "});",
    "test('delta',()=>assert.equal(delta,2));"
  ].join('\n'));
  const hunk={start:1,added:['export const delta=2;'],removed:['export const delta=1;']};
  const result=await nodeTrial(state(root),{files:['count.test.mjs']},hunk,{file:'lib/count.js',line:1});
  assert.equal(result.different,true);
  assert.deepEqual(result.rows.map(r=>[r.baseline,r.variant,r.changed]),[
    ['pass','pass',false],['fail','pass',true]
  ]);
  assert.equal(result.lanes[0].file,'count.test.mjs');
  assert.equal(existsSync(join(root,'ran')),false);
  assert.equal(readFileSync(join(root,'lib/count.js'),'utf8'),'export const delta=2;\nexport const keep=5;\n');
});

test('时区从模块初始化起生效，父进程和原用例保持不变',async()=>{
  using tmp=temporary();
  const tz=process.env.TZ;
  writeFileSync(join(tmp.path,'zone.mjs'),'export const zone=process.env.TZ;');
  writeFileSync(join(tmp.path,'utc.test.mjs'),[
    "import test from 'node:test';",
    "import {zone} from './zone.mjs';",
    "test('UTC',()=>{if(zone!=='UTC')throw Error('not UTC')});"
  ].join('\n'));
  writeFileSync(join(tmp.path,'sh.test.cjs'),[
    "const test=require('node:test');",
    "test('Shanghai',()=>{if(process.env.TZ!=='Asia/Shanghai')throw Error('wrong zone')});"
  ].join('\n'));
  const original=state(tmp.path);
  const result=await nodeTrial(original,{});
  assert.equal(result.different,true);
  assert.deepEqual(result.rows.map(r=>[r.baseline,r.variant]),[['fail','pass'],['pass','fail']]);
  assert.equal(process.env.TZ,tz);
  assert.equal(readWorkspace(tmp.path).version,original.project.version);
});

test('缺失依赖和用例名称漂移都不作为实验结论',async()=>{
  using tmp=temporary();
  writeFileSync(join(tmp.path,'passing.test.mjs'),"import test from 'node:test';test('ok',()=>{});");
  writeFileSync(join(tmp.path,'absent.test.mjs'),"import test from 'node:test';import './missing.mjs';");
  writeFileSync(join(tmp.path,'label.test.mjs'),"import test from 'node:test';test(process.env.TZ,()=>{});");
  const input=state(tmp.path);
  for(const file of ['absent.test.mjs','label.test.mjs']){
    const result=await nodeTrial(input,{files:[file,'passing.test.mjs']});
    assert.equal(result.different,null);
    assert.deepEqual(result.rows,[]);
  }
});
