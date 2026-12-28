import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempDisposableSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createExplorer} from '../../core/explorer.mjs';
import {readWorkspace} from '../../core/workspace.mjs';
import {saveExploration,listExplorations,loadExploration,forgetExploration} from '../../core/explore-actions.mjs';

function fixture(t,root){
  const store=join(root,'.progress');
  const prior=process.env.GLASSBOX_EXPLORATIONS_DIR;
  process.env.GLASSBOX_EXPLORATIONS_DIR=store;
  t.after(()=>{
    if(prior===undefined)delete process.env.GLASSBOX_EXPLORATIONS_DIR;
    else process.env.GLASSBOX_EXPLORATIONS_DIR=prior;
  });
  const write=(file,body)=>writeFileSync(join(root,file),body);
  write('index.html','<button id="store">保存笔记</button>');
  write('app.js',"import {save} from './store.js';\ndocument.querySelector('#store').onclick=()=>save();");
  write('store.js',"import {value} from './value.js';\nexport function save(){localStorage.setItem('notes',value)}");
  write('value.js',"export const value='SENSITIVE_SOURCE';");
  write('other.py','x=1');
  return {write,store,open:()=>createExplorer(readWorkspace(root))};
}
test('跨版本记录按证据区分：无关变化只读、间接依赖变化需复验、位置移动后重新定位',t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-history-'));
  const root=tmp.path,{write,store,open}=fixture(t,root);
  const ex=open(),id=ex.search('保存笔记')[0].id;
  const question='保存在哪里？';
  const result={text:'预测与实测',sites:[{file:'store.js',line:2,label:'写入'}]};
  const {key}=saveExploration(root,ex,{question,id,file:'store.js',line:2,result});
  const path=join(store,readdirSync(store)[0],key+'.json');
  assert.doesNotMatch(readFileSync(path,'utf8'),/SENSITIVE_SOURCE/);
  write('other.py','x=2');
  const unrelated=open(),saved=loadExploration(root,unrelated,key);
  assert.equal(saved.stale,false);
  assert.equal(saved.historical,true);
  assert.match(saved.result.text,/历史结果.*尚未/);
  assert.throws(()=>saveExploration(root,unrelated,saved),/历史结果/);
  write('value.js','export const value=7;');
  const changed=loadExploration(root,open(),key);
  assert.deepEqual(changed.changedFiles,['value.js']);
  assert.equal(changed.stale,true);
  assert.equal(changed.question,question);
  assert.equal(changed.previousText,result.text);
  for(const field of ['file','line','id','result','questionPosition'])assert.ok(!(field in changed));
  write('app.js','\n\n'+readFileSync(join(root,'app.js'),'utf8'));
  const next=open();
  const relocated=loadExploration(root,next,key);
  assert.notEqual(relocated.candidateId,id);
  assert.equal(relocated.candidateId,next.search('保存笔记')[0].id);
  write('app.js','// no action');
  assert.equal(loadExploration(root,open(),key).candidateId,undefined);
});

test('多条记录保留关联、兼容旧格式，逐条删除互不影响；损坏文件不会挡住其他记录',t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-legacy-'));
  const root=tmp.path,{store,open,write}=fixture(t,root);
  const ex=open();
  const a=saveExploration(root,ex,{file:'store.js',line:1});
  const b=saveExploration(root,ex,{file:'store.js',line:2});
  const c=saveExploration(root,ex,{file:'other.py',line:1});
  const key=createHash('sha256').update(process.platform==='win32'?root.toLowerCase():root).digest('hex');
  const old=join(store,key+'.json');
  writeFileSync(old,JSON.stringify({version:ex.project.version,savedAt:new Date().toISOString(),file:'app.js',line:1}));
  assert.equal(loadExploration(root,ex,'legacy').line,1);
  const rows=listExplorations(root,ex);
  assert.equal(rows.length,4);
  assert.deepEqual(rows.find(r=>r.key===a.key).relatedKeys,[b.key]);
  assert.deepEqual(rows.find(r=>r.key===c.key).relatedKeys,[]);
  forgetExploration(root,'../other.py');
  assert.equal(readFileSync(join(root,'other.py'),'utf8'),'x=1');
  forgetExploration(root,a.key);
  assert.equal(loadExploration(root,ex,a.key),null);
  assert.equal(loadExploration(root,ex,b.key).line,2);
  write('other.py','x=2');
  assert.equal(loadExploration(root,open(),'legacy').stale,true);
  writeFileSync(old,JSON.stringify({version:ex.project.version,savedAt:new Date().toISOString(),evidenceFiles:{}}));
  assert.equal(listExplorations(root,ex).find(r=>r.key==='legacy').status,'记录损坏');
  writeFileSync(old,'incomplete');
  assert.equal(listExplorations(root,ex).length,3);
  assert.throws(()=>loadExploration(root,ex,'legacy'),/无法读取/);
  forgetExploration(root);
  assert.deepEqual(listExplorations(root,ex),[]);
});

test('连续观察记录只保存报告字段，不把可回放的表单和请求写入历史',t=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),'gb-flow-history-'));
  const root=tmp.path,{store,open}=fixture(t,root),ex=open();
  const site={file:'app.js',line:2,label:'写入',params:['PRIVATE'],body:'PRIVATE'};
  const result={kind:'flow',text:'操作报告',sites:[site],others:[site],actions:[{input:'PRIVATE'}]};
  const {key}=saveExploration(root,ex,{result});
  const path=join(store,readdirSync(store)[0],key+'.json');
  assert.doesNotMatch(readFileSync(path,'utf8'),/PRIVATE/);
  assert.equal(loadExploration(root,ex).result.sites[0].line,2);
});
