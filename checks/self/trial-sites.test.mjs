import test from 'node:test';
import assert from 'node:assert/strict';
import {indexTrials} from '../../studio/sites.js';
import {versionInfo} from '../../studio/records.js';

const project={id:'reader',version:'v1',sources:{
  'main.js':'read();\n  \nrender();',
  'limit.js':'Math.min(n,160);',
  'other.js':'help();'
}};
const read={file:'main.js',line:1},render={file:'main.js',line:3};
const limit={file:'limit.js',line:1};
const operation={id:'open',projectId:project.id,version:project.version,steps:[read,render]};

test('保存时停在另一条操作，也会核对同组实验的源码，排除异版和其他项目',()=>{
  const run={...operation,liveSource:'manual'};
  const companion={...run,id:'create',results:[{baseline:[limit],steps:[]}]};
  const unrelated={...run,id:'foreign',steps:[{file:'other.js',line:1}]};
  const snapshot={project:{...project,offline:'demo'},run,
    companions:[companion,{...unrelated,version:'old'},{...unrelated,projectId:'different'}]};
  const changed=file=>versionInfo({...project,version:'v2',sources:{...project.sources,[file]:'changed();'}},snapshot);
  assert.match(changed('limit.js'),/需复验/);
  assert.doesNotMatch(changed('other.js'),/复验/);
});

test('同一实验跨阶段反复经过一行只列一次，保留每次证据和另一次相同实验',()=>{
  const result={
    baseline:[read,render],steps:[render],
    reopened:{baseline:[render],variant:[]},
    followup:{baseline:[],variant:[read,render,render]}
  };
  const repeat=structuredClone(result);
  const run={...operation,results:[result,repeat]};
  const site=indexTrials(project,[run,structuredClone(run)]).get('main.js').get(3);
  assert.equal(site.size,2);
  for(const trial of [result,repeat]){
    const hit=site.get(trial);
    assert.equal(hit.run,run);
    assert.equal(hit.result,trial);
    assert.deepEqual(hit.entries.map(e=>[e.phase,e.side,e.index]).sort(),[
      ['当场','基准',1],['当场','改动',0],['重开后','基准',0],
      ['重开再选后','改动',1],['重开再选后','改动',2]
    ].sort());
  }
});

test('缺失基准时不借用现场步骤，也不把选择的改动当成已执行',()=>{
  const result={optionId:'skip',steps:[render]};
  const run={...operation,options:[{id:'skip',...read}],results:[result]};
  const sites=indexTrials(project,[run]).get('main.js');
  const evidence=line=>sites.get(line).get(result).entries.map(e=>[e.kind,e.side,e.phase]);
  assert.deepEqual(evidence(1),[['condition',undefined,undefined]]);
  assert.deepEqual(evidence(3),[['step','改动','当场']]);
});

test('旧版本与其他项目即便操作编号相同也不串入，空行、越界及不存在的文件不算命中',()=>{
  const result={steps:[read,{...read,line:2},{...read,line:4},{...read,line:'3'},
    {file:'missing.js',line:1}],rows:[{left:{...limit,line:0}}]};
  const run={...operation,results:[result]};
  const index=indexTrials(project,[{...run,version:'old'},{...run,projectId:'other'},run]);
  assert.deepEqual([...index.keys()],['main.js']);
  assert.deepEqual([...index.get('main.js').keys()],[1]);
  assert.equal(index.get('main.js').get(1).get(result).run,run);
});

test('仅在实测表出现的取小值计算也可回查，只有相关文件变化才要求复验',()=>{
  const result={rows:[{name:'取较小值',before:48,after:24,left:limit,right:limit}]};
  const run={...operation,results:[result]};
  const hit=indexTrials(project,[run]).get('limit.js').get(1).get(result);
  assert.deepEqual(hit.entries.map(e=>[e.kind,e.phase,e.side,e.index]).sort(),[
    ['cell','实测表','基准',0],['cell','实测表','改动',0]
  ].sort());
  const changed=file=>versionInfo({...project,version:'v2',
    sources:{...project.sources,[file]:'changed();'}},{project,run});
  assert.doesNotMatch(changed('other.js'),/复验/);
  assert.match(changed('limit.js'),/需复验/);
});
