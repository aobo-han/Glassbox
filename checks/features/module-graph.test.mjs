import {test} from 'node:test';
import assert from 'node:assert/strict';
import {moduleGraph} from '../../studio/features/module-graph.js';

test('directory dependencies retain both directions of a cycle and exact import lines',()=>{
  const graph=moduleGraph({
    'entry.mjs':"// entry\nimport {store} from './db/store.js';\nawait import('./db/store.js');",
    'db/store.js':"export * from './helper.js';\nexport {start} from '../entry.mjs';",
    'db/helper.js':'export const store = 1;'
  });
  assert.equal(graph.count,4);
  const db=graph.nodes.find(n=>n.name==='db/');
  assert.deepEqual(db.incoming.get('./'),[
    {from:'entry.mjs',line:2,to:'db/store.js',kind:'import'},
    {from:'entry.mjs',line:3,to:'db/store.js',kind:'import()'}
  ]);
  assert.deepEqual(db.outgoing.get('./'),[{from:'db/store.js',line:2,to:'entry.mjs',kind:'export'}]);
  assert.deepEqual(db.inside,[{from:'db/store.js',line:1,to:'db/helper.js',kind:'export'}]);
});

test('import-like text, runtime paths and files outside the snapshot create no edges',()=>{
  const {nodes,count}=moduleGraph({
    'entry.js':`// import './real.js'
      const fake="export * from './real.js'";
      import('node:fs');
      import('../real.js');
      import('./missing.js');
      import(name);
      throw new Error('do not evaluate');
    `,
    'real.js':'export const value = 1;',
    'broken.js':"import './real.js'; const =;"
  });
  assert.equal(count,0);
  assert.deepEqual(nodes,[]);
});
