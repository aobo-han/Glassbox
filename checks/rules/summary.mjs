// Holdout-specific assertions live here, outside the product and the browser driver.
import {readFile,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const dir=new URL('../../reports/',import.meta.url);
const projects=[];
const total={events:0,interactions:0,requests:0,readbacks:0,rules:0};
const distribution={};
for(const [slug,repo,revision] of [
  ['rule-smartedu','ankittech68/smartedu-student-managementt','4658e83a9a080cb901ab617d850cb9c91be0bc91'],
  ['rule-budget','snubsteel/SE3200-Expense-Tracker-2025-Group-2','28f9563bf2c52a0fcb35c1908ec8a08672876e4a'],
  ['rule-dining','pradipbedre/PERN-Restaurant-Finder-App','b611c2546bc4a3da6620a7efa70b5e27e8a67f40'],
  ['rule-control']
]){
  const file='rules-'+slug+'.json';
  const {passed,metrics,actions,reasoning}=JSON.parse(await readFile(new URL(file,dir),'utf8'));
  assert(passed&&metrics.evidenceJump&&reasoning.strategy==='inference',slug);
  const {rules,roles}=reasoning;
  const by=(kind,field,status)=>rules.find(r=>r.kind===kind&&r.field===field&&r.status===status);
  const sequence=(r,path)=>r.runs.map(id=>actions.find(a=>a.run===id).requests.find(q=>q.path===path));
  if(slug==='rule-control'){
    assert(by('range','duration','violation'));
    assert(by('range','quantity','blocked'));
    assert.equal(rules.filter(r=>r.status==='violation').length,1);
    continue;
  }
  if(slug==='rule-smartedu'){
    assert.deepEqual(roles.filter(r=>r.observed).map(r=>r.name).sort(),['admin','student','teacher']);
    const failures=sequence(by('length','first_name','observed'),'/api/students');
    assert.deepEqual(failures.map(q=>q.status),[200,500,500]);
    assert(failures.slice(1).every(q=>q.sent&&q.readbacks.some(d=>d.table==='students'&&d.before===d.after)));
    const ratio=sequence(by('ratio','marksObtained','observed'),'/api/marks');
    assert.equal(ratio.length,3);
    assert(ratio.every(q=>q.sent&&q.echoed&&q.readbacks.some(d=>d.table==='marks'&&+d.after>+d.before)));
  }else if(slug==='rule-budget'){
    assert(by('range','amount_cents','blocked')&&by('transform','amount_cents','observed'));
    assert.deepEqual(sequence(by('length','name','blocked'),'/api/categories').map(q=>q.status),[201,400,400]);
    assert.deepEqual(sequence(by('guard','annual_income_cents','observed'),'/api/budget/summary').map(q=>q.status),[400,400,200]);
  }else{
    for(const f of ['rating','price_range'])assert.equal(by('range',f,'observed').runs.length,3);
    assert(by('foreign','restaurant_id','observed'));
    assert(actions.some(a=>a.requests.some(q=>q.readbacks.some(d=>d.links?.includes('restaurant_id:restaurants:0:1')))));
  }
  const counts={};
  for(const r of rules){
    counts[r.status]=(counts[r.status]||0)+1;
    distribution[r.status]=(distribution[r.status]||0)+1;
  }
  const values={events:metrics.actions,interactions:actions.filter(a=>!['replica','page'].includes(a.mode)).length,
    requests:metrics.requests,readbacks:metrics.readbacks,rules:rules.length};
  for(const key in total)total[key]+=values[key];
  projects.push({slug,repo:'https://github.com/'+repo,revision,file,values,counts,roles:roles.filter(r=>r.observed).map(r=>r.name)});
}
await writeFile(new URL('rules-summary.json',dir),JSON.stringify({total,distribution,projects,
  control:{file:'rules-rule-control.json',synthetic:true,excludedFromTotals:true,blocked:1,violation:1}},null,2)+'\n');
console.log({total,distribution});
