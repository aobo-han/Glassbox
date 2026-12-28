import assert from 'node:assert/strict';
import test from 'node:test';
import {connect} from '../../core/observe-network.mjs';
import {launch,origin} from '../../core/observe-page.mjs';
import {timeline} from '../../core/observe-timeline.mjs';

test('跨端口异步请求按集合和唯一 ID 比对，不把相同表或另一条记录当作读回',async()=>{
  const browser=await launch();
  try{
    const sources={'index.html':'<script src="/app.js"></script>','app.js':`
      const baseURL='http://localhost:9099';
      function dispatch(path,method) {return Promise.resolve().then(()=>fetch(baseURL+path,{method}))}
      function update(){return dispatch('/notes/5/publish','PATCH')}
      function reload(){return dispatch('/notes','GET')}`};
    let json,received;
    const server={async send({method,path}){
      received=path;
      return {status:200,body:Buffer.from(JSON.stringify(json)).toString('base64'),
        headers:{'access-control-allow-origin':origin,'content-type':'application/json'},
        sites:method==='GET'?[{kind:'sql',table:'notes',op:'SELECT',label:'查询'}]:
          [{kind:'readback',table:'notes',updated:1,label:'独立回读'}]};
    }};
    const api=await connect(browser,new Map(Object.entries(sources)),{sources},{entry:'index.html'},server);
    const record=timeline();
    await api.run(()=>api.page.goto(origin));
    json={id:5,status:'PUBLISHED',token:'do-not-save'};
    const {requests:write}=await api.run(()=>api.page.evaluate(()=>update().then(()=>true)));
    assert.equal(received,'/notes/5/publish');
    assert.ok(write[0].front.some(site=>site.file==='app.js'&&site.line===4));
    record({id:2,label:'发布'},write,[],'/',0);
    for(const rows of [[{id:7,status:'DRAFT'}],[json,json],[{id:7},json]]){
      json=rows;
      const {requests}=await api.run(()=>api.page.evaluate(()=>reload().then(()=>true)));
      const result=record({id:1,label:'刷新页面'},requests,[],'/',0);
      assert.equal(result.text.includes('ID 一致'),rows[0].id===7&&rows.length===2);
      assert.doesNotMatch(JSON.stringify(result),/do-not-save|DRAFT/);
      if(rows[0].id===7&&rows.length===2)assert.match(result.text,/status=PUBLISHED\n  刷新后重新读取了第 1 步/);
    }
  }finally{await browser.close()}
});
