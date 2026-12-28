import test from 'node:test';
import assert from 'node:assert/strict';
import {inferRules} from '../../integrations/live/rules.mjs';
import {inference} from '../../studio/live/inference.js';
import {tableStatements} from '../../core/project-schema.mjs';
import {sqlSchema} from '../../integrations/sql/metadata.mjs';

test('Unseen names and unit changes change the next trial; inconsistent repeats stay unresolved',()=>{
  for(const [from,to,scale,limit] of [['depth','microns',1000,50],['sample','units',10,80]]){
    const source={'entry.jsx':`const data={${to}:Math.round(form.${from}*${scale})}`,
      'server/validation.js':`const input=z.object({${to}: z.number().gt(${limit})});`};
    const state={actions:[]};
    const policy=inference(inferRules(source,{tables:[{name:'objects',columns:[{name:to,nullable:true}]}]}),state,false,/delete/);
    const scene={items:[{label:'Create',form:true,key:'k',fields:[{hints:[from],type:'number'}]}]};
    const take=(id,status,after)=>{
      const plan=policy.next(scene);
      const request={seq:id,method:'POST',path:'/objects',status,sent:true,db:[{table:'objects',kind:'write',before:0,after}]};
      const a={runId:'run'+id,requests:[request],role:'operator'};
      state.actions.push(a);
      policy.observe(a,plan,{已设置探测值:true});
      return plan.test.number;
    };
    assert.equal(take(1,201,1),(limit+1)/scale);
    assert.equal(take(2,400,0),limit/scale);
    assert.equal(take(3,201,1),limit/scale);
    assert.equal(state.reasoning.rules.find(r=>r.kind==='range').status,'inconclusive');
  }
});

test('Scope an imported guard to its mounted route, without exporting secrets or inferring access from comments',()=>{
  const index=inferRules({'server/app.js':"const api=require('./work'); app.use('/batch',api)",
    'server/work.js':"// requireRole('ignored')\nrouter.get('/:id',requireRole('Auditor'),handler); const shape={password:z.string().min(9)}"});
  assert.deepEqual(index.roles.map(r=>r.name),['auditor']);
  assert.equal(index.rules[0].endpoint,'/batch/:id');
  assert.equal(index.rules[0].line,2);
  assert.equal(JSON.stringify(index).includes('password'),false);
});

test('A valid schema is retained without running sample writes or database commands',()=>{
  const sql="CREATE DATABASE sample; CREATE TABLE cards(id SERIAL PRIMARY KEY); INSERT INTO cards VALUES(1); DROP TABLE cards; SELECT 1;";
  assert.deepEqual(tableStatements(sql).map(s=>s.sql),['CREATE TABLE cards(id SERIAL PRIMARY KEY)']);
});

test('A disjunction is not two bounds and a negated interval is not an interval',async()=>{
  for(const [expr,expected] of [['((x >= 3) AND (x <= 9))',2],['(x < 1 OR x > 8)',0],['NOT ((x >= 3) AND (x <= 9))',0]]){
    const out=[[{tbl:'events',col:'x',typ:'integer',nullable:'YES'}],[],[{tbl:'events',expr}]];
    const {tables}=await sqlSchema('postgresql',async()=>out.shift());
    assert.equal(tables[0].checks?.length||0,expected);
  }
});
