import test from 'node:test';
import assert from 'node:assert/strict';
import {numericCheck,sqlSchema} from './metadata.mjs';

test('only simple numeric comparisons are accepted',()=>{
  assert.deepEqual(numericCheck('((stock >= 0))'),{name:'stock',op:'>=',value:0});
  assert.deepEqual(numericCheck('(price >= (0)::numeric)'),{name:'price',op:'>=',value:0});
  for(const expression of ['password > 1','stock > 0 OR true','stock > random()'])assert.equal(numericCheck(expression),null);
});

test('catalog projection omits sensitive columns and restricts checks',async()=>{
  let n=0;
  const schema=await sqlSchema('postgresql',async()=>{
    if(n++===0)return [
      {tbl:'items',col:'id',typ:'integer',nullable:'NO'},
      {tbl:'items',col:'stock',typ:'integer',nullable:'NO'},
      {tbl:'items',col:'password',typ:'text',nullable:'YES'}
    ];
    if(n===2)return [{tbl:'items',col:'id',kind:'p'}];
    return [{tbl:'items',expr:'(stock >= 0)'},{tbl:'items',expr:"password <> 'secret'"}];
  });
  assert.deepEqual(schema,{tables:[{name:'items',columns:[
    {name:'id',type:'integer',nullable:false,primary:true,unique:true},
    {name:'stock',type:'integer',nullable:false,min:0}
  ],checks:['stock >= 0']}]});
});
