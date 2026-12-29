import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempDisposableSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createWorkspaceState} from './workspace-state.mjs';

const temporary=()=>mkdtempDisposableSync(join(tmpdir(),'glassbox-state-'));
const hasGit=spawnSync('git',['--version'],{windowsHide:true}).status===0;
function git(cwd,...args){
  execFileSync('git',['-c','user.name=Glassbox','-c','user.email=tests@example.org',
    '-c','commit.gpgsign=false','-c','core.hooksPath=unused-hooks',...args],{cwd,windowsHide:true,stdio:'pipe'});
}

test('无 Git 时仍返回完整功能树；重排行号不挪动画布 ID',async()=>{
  using tmp=temporary();
  const project=createWorkspaceState(tmp.path);
  assert.deepEqual((await project.read()).snapshot.features,[]);
  const file=join(tmp.path,'api.js');
  const text="app.post('/save',()=>save());\napp.get('/load',()=>load());";
  writeFileSync(file,text);
  const {snapshot,explorer,ids,features}=await project.read();
  assert.equal(snapshot.rootName,tmp.path.split(/[\\/]/).at(-1));
  assert.deepEqual(snapshot.dirtyFiles,[]);
  assert.deepEqual(snapshot.attachStatus,{connected:false});
  assert.equal(snapshot.branch,undefined);
  assert.equal(snapshot.features.length,2);
  const [save,load]=snapshot.features;
  assert.equal(save.category,'route');
  assert.equal(save.fileCount,1);
  assert.equal(save.entry.file,'api.js');
  assert.equal(save.entry.line,1);
  assert.equal(save.hasRuntimeEvidence,false);
  assert.equal(save.diff,undefined);
  assert.equal(ids.get(features.get(load.id)),load.id);
  assert.equal((await project.read()).explorer,explorer);
  writeFileSync(file,'// new comment\n'+text);
  const newer=(await project.read()).snapshot;
  assert.notEqual(snapshot.version,newer.version);
  assert.equal(newer.features[0].entry.line,2);
  assert.deepEqual(newer.features.map(f=>f.id),[save.id,load.id]);
});

test('按行映射暂存、未暂存与新文件；只标出实际引用共用函数的入口',{skip:!hasGit},async()=>{
  using tmp=temporary();
  const root=join(tmp.path,'web');
  mkdirSync(root);
  git(tmp.path,'init','-b','topic/v2');
  writeFileSync(join(root,'index.html'),'<button id="a">发布</button><button id="b">保存</button><button id="c">退出</button>');
  const app=[
    'import {save,exit} from "./本地 库.js";',
    "document.querySelector('#a').onclick=()=>save(1);",
    "document.querySelector('#b').onclick=()=>save(2);",
    "document.querySelector('#c').onclick=()=>exit();"
  ];
  const lib=[
    'export function save(n){',
    '  const value=n;',
    '  if(!value)return;',
    '  localStorage.setItem("count",value);',
    '}',
    'export function exit(){return 1}'
  ];
  const data=join(root,'本地 库.js');
  writeFileSync(join(root,'app.js'),app.join('\n'));
  writeFileSync(data,lib.join('\n'));
  git(tmp.path,'add','.');
  git(tmp.path,'commit','-m','initial');
  lib[1]='  const value=n+1;';
  writeFileSync(data,lib.join('\n'));
  git(root,'add','.');
  lib.splice(3,1);
  writeFileSync(data,lib.join('\n'));
  writeFileSync(join(root,'app.js'),app.join('\n').replace('save(1)','save(3)'));
  writeFileSync(join(root,'new.js'),"app.post('/save',()=>{});");
  writeFileSync(join(tmp.path,'outside.js'),'foo()');
  mkdirSync(join(root,'.glassbox'));
  writeFileSync(join(root,'.glassbox','canvas.json'),'{}');
  const {snapshot,hunks}=await createWorkspaceState(root).read();
  assert.equal(snapshot.branch,'topic/v2');
  assert.deepEqual(snapshot.dirtyFiles,['app.js','new.js','本地 库.js']);
  const byName=name=>snapshot.features.find(f=>f.name===name);
  assert.equal(byName('发布').fileCount,2);
  assert.deepEqual(byName('发布').diff,{status:'modified',changedFiles:['app.js','本地 库.js'],hunkCount:3});
  assert.deepEqual(byName('保存').diff,{status:'impacted',changedFiles:['本地 库.js'],hunkCount:2});
  assert.equal(byName('退出').diff,undefined);
  assert.deepEqual(byName('POST /save').diff,{status:'added',changedFiles:['new.js'],hunkCount:1});
  assert.deepEqual(hunks.get('本地 库.js'),[
    {start:2,added:['  const value=n+1;'],removed:['  const value=n;']},
    {start:3,added:[],removed:['  localStorage.setItem("count",value);']}
  ]);
  unlinkSync(data);
  const removed=await createWorkspaceState(root).read();
  const broken=removed.snapshot.features.find(f=>f.id===byName('保存').id);
  assert.deepEqual(broken.diff,{status:'impacted',changedFiles:['本地 库.js'],hunkCount:1});
});

test('防抖后推送源码变动，提交清空影响时即使源码版本未变也推送',{skip:!hasGit,timeout:15000},async()=>{
  using tmp=temporary();
  git(tmp.path,'init','-b','main');
  const file=join(tmp.path,'index.js');
  writeFileSync(file,'function run(){return 0}');
  let next=Promise.withResolvers();
  const project=createWorkspaceState(tmp.path,{onDiff:event=>next.resolve(event)});
  try{
    project.watch();
    const {snapshot}=await project.read();
    const [feature]=snapshot.features;
    assert.equal(feature.diff.status,'added');
    for(let i=1;i<4;i++)writeFileSync(file,'function run(){return '+i+'}');
    const event=await next.promise;
    assert.deepEqual(event.dirtyFiles,['index.js']);
    assert.deepEqual(event.affectedFeatureIds,[feature.id]);
    assert.ok(Number.isFinite(event.timestamp));
    const {project:latest,explorer}=await project.read();
    assert.equal(latest.sources['index.js'],'function run(){return 3}');
    next=Promise.withResolvers();
    git(tmp.path,'add','.');
    git(tmp.path,'commit','-m','first');
    const clean=await next.promise;
    assert.deepEqual(clean.dirtyFiles,[]);
    assert.deepEqual(clean.affectedFeatureIds,[]);
    assert.equal((await project.read()).explorer,explorer);
  }finally{project.close()}
});
