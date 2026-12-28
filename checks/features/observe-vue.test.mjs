import assert from 'node:assert/strict';
import {existsSync,mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {join,relative,resolve,sep} from 'node:path';
import test from 'node:test';
import {buildPages} from '../../core/observe-build.mjs';
import {connect} from '../../core/observe-network.mjs';
import {launch,origin} from '../../core/observe-page.mjs';
import {readWorkspace} from '../../core/workspace.mjs';

// Set GLASSBOX_VUE_RUNTIME to a scratch directory with Vue 3, Vite and
// @vitejs/plugin-vue installed. The fixture is a nested workspace package.
test('Vue 单文件组件：从实际 HTTP 请求还原组件及 TS 调用行，不加载工程配置和环境',async t=>{
  if(!process.env.GLASSBOX_VUE_RUNTIME)return t.skip('未指定 Vue 测试运行环境');
  const root=resolve(process.env.GLASSBOX_VUE_RUNTIME);
  using app=mkdtempDisposableSync(join(root,'frontend-'));
  const write=(file,code)=>writeFileSync(join(app.path,file),code);
  write('index.html','<div id="app"></div><script type="module" src="/main.ts"></script>');
  write('main.ts',"import {createApp} from 'vue'; import View from './View.vue'; createApp(View).mount('#app');");
  write('api.ts',[
    'export function send(path:string){',
    "  return fetch(import.meta.env.VITE_API || path,{method:'POST'});",
    '}'
  ].join('\n'));
  write('View.vue',[
    '<script setup lang="ts">',
    "import {send} from './api';",
    'async function mark(){',
    "  await send('/mark');",
    '}',
    '</script>',
    '<template><button @click="mark">标记</button></template>',
    '<style scoped>button{display:block}</style>'
  ].join('\n'));
  write('vite.config.ts',"throw Error('不应执行项目配置')");
  write('.env','VITE_API=/unexpected');
  const prefix=relative(root,app.path).split(sep).join('/')+'/';
  const sources=Object.fromEntries(Object.entries(readWorkspace(app.path).sources).map(([k,v])=>[prefix+k,v]));
  write('View.vue','<template>改变后的文件</template>');
  const entry=prefix+'index.html';
  const {baseline}=await buildPages(root,{sources},entry,undefined,{journey:true});
  assert.ok(!existsSync(join(app.path,'dist')));
  const browser=await launch();
  try{
    const server={send:async()=>({status:204,body:'',headers:{},sites:[]})};
    const {page,run}=await connect(browser,baseline,{sources},{entry},server);
    await page.goto(origin+'/');
    const {requests}=await run(()=>page.getByRole('button',{name:'标记'}).click());
    assert.equal(requests.length,1);
    assert.equal(requests[0].method,'POST');
    assert.equal(requests[0].path,'/mark');
    assert.deepEqual(requests[0].front.map(s=>[s.file,s.line]),[[prefix+'View.vue',4],[prefix+'api.ts',2]]);
  }finally{await browser.close()}
});
