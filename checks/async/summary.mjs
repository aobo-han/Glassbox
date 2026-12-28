// Sample-specific expectations are evaluated offline, never during planning.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
const out=new URL('../../reports/',import.meta.url);
const total={projects:0,experiments:0,rounds:0,copies:0,actions:0,requests:0,links:0,overlappingPairs:0,lostResponses:0};
const projects=[];
for(const [slug,repo,revision,table,line] of [
  ['mesh-task','Ajith66310/task-manager-full','da6e0f731b0e1562e34328181a88626e371256d4','task-service/tasks',14],
  ['mesh-pizza','MadhavDhatrak/Cloud-native-E-commerce','c89cf5e1a95a653c7747f71aa782fce6010ae8f6','order-service/orders',16],
  ['mesh-notes','Suyash-Dhakal/notes-microservices','6efcb78367a0c7f29f4b59030038b2bdbef5299c','notes-service/notes',39],
  ['async-sport','Datkewww123/Sport_Shop_Microservices','b928ab2b49d68fd517b5d27f5ca36f110c2ef2ba','order-service/orders',72]
]){
  const file='async-'+slug+'.json';
  const data=JSON.parse(await readFile(new URL(file,out),'utf8'));
  const {results,actions,requests,links,dependencies=[]}=data;
  assert.equal(data.slug,slug);
  assert.deepEqual(results.map(x=>x.kind),slug==='async-sport'?['event','atomic']:['race']);
  assert.equal(links,results.reduce((n,x)=>n+x.sites.length,0));
  for(const item of results){
    assert.equal(item.status,'verified');
    assert.equal(item.table,table);
    assert(item.diagnosis&&item.sites.some(s=>item.diagnosis.includes(s.file.split('/').at(-1)+':'+s.line)));
    assert(item.services.length>=2);
    assert.equal(item.rounds.length,2);
    assert.deepEqual(item.rounds[0],item.rounds[1]);
    for(const {baseline:a,patched:b} of item.rounds){
      if(item.kind==='race'){
        assert.deepEqual([a.race,a.retry,a.independent],[2,2,1]);
        assert.deepEqual([b.race,b.retry,b.independent],[1,1,1]);
        assert.deepEqual(a.writes,[1,1,1,1,1]);
        assert.deepEqual(b.writes,[0,1,1,0,1]);
        assert(a.overlap&&b.overlap&&a.statuses[2]===503&&b.statuses[2]===503);
        assert.equal(b.reused,2);
        total.overlappingPairs+=2;total.lostResponses+=2;
      }

      if(item.kind==='event'){
        assert.deepEqual([a.published,a.lost,a.redelivered,a.consumed,a.completed],[1,1,0,0,0]);
        assert.deepEqual([b.published,b.lost,b.redelivered,b.consumed,b.completed],[1,1,1,1,1]);
        assert([a,b].every(x=>x.linked&&x.failed===0&&x.topic==='order:events'));
        assert.deepEqual(b.changes.map(c=>c.kind),['publish','redeliver','consume','consumed']);
        assert(item.services.includes('notification-service'));
        assert.deepEqual(item.sites.map(s=>s.line),[line,20,26]);
      }
      if(item.kind==='atomic'){
        assert.deepEqual([a.remaining,a.retryRows,a.stock],[1,2,[[20,18,16]]]);
        assert.deepEqual([b.remaining,b.retryRows,b.stock],[0,1,[[20,20,18]]]);
        assert.deepEqual(b.failure,['BEGIN','ROLLBACK']);
        assert.deepEqual(b.success,['BEGIN','COMMIT']);
        assert.equal(b.secondary,'order-service/order_items');
        assert.equal(b.compensated,1);
        assert(b.restored&&!a.restored);
        assert.deepEqual(item.sites.map(s=>s.line),[281,line,90,223,294]);
      }
    }
    if(item.kind==='race'){
      const write=item.sites.find(s=>s.role==='写入位置');
      assert.equal(write.line,line);
      assert(write.file.startsWith('server/'+item.service+'/'));
      assert.equal(item.sites.length,3);
    }
    total.experiments++;
    total.rounds+=item.rounds.length;
    total.copies+=item.rounds.length*2;
  }
  assert(Number.isInteger(actions)&&Number.isInteger(requests)&&actions>0&&requests>0);
  total.projects++;total.links+=links;total.actions+=actions;total.requests+=requests;
  projects.push({slug,repo:'https://github.com/'+repo,revision,file,actions,requests,dependencies,
    frontend:slug==='async-sport'?'本地 API 表单与本地网关':'上游前端',
    findings:results.map(({kind,service,table,request,sites,services,diagnosis,rounds})=>
      ({kind,service,table,request,services,sites,diagnosis,...rounds[0]}))});
}
assert.equal(total.links,17);
const scope='独立副本上的模拟故障与临时修复对照。单进程操作标记不跨重启；回调完成不代表外部邮件送达；实验没有改动上游业务源码。';
await writeFile(new URL('async-summary.json',out),JSON.stringify({scope,total,projects},null,2)+'\n');
console.log(total);
