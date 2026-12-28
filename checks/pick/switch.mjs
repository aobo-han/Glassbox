import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkedTrial} from '../../studio/step-trial.js';

// Separate clean profile: unlike the read-only workbench checks we allow
// explicit, local self experiments. Never allow a login or a model request.
export async function verifySwitch(browser,origin){
  const page=await browser.newPage({viewport:{width:1370,height:925}});
  const errors=[],posts=[],endpoint=origin+'/api/studio/self/run';
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const req=route.request();
    if(req.method()==='GET'&&new URL(req.url()).origin===origin)return route.continue();
    if(req.method()==='POST'&&req.url()===endpoint){
      posts.push(req.postDataJSON());
      return route.continue();
    }
    errors.push(req.method()+' '+req.url());return route.abort();
  });
  const ui=s=>page.locator(s),click=s=>ui(s).click();
  const path=n=>'#path [data-step="'+(n-1)+'"]';
  const draft='private-'+Date.now();
  const current=async()=>({
    step:await ui('#path [aria-pressed=true]').getAttribute('data-step'),
    detail:await ui('#inspect').innerText(),topic:await ui('#topic').innerText(),
    draft:await ui('#question').inputValue(),run:await ui('#runs').inputValue(),
    picture:await page.frameLocator('#projectArea iframe').locator('.snapshot').innerText()
  });
  async function observe(start,control){
    if(start)await click(path(start));
    await click('#watchAction');
    await ui('#watchAction[aria-pressed=true]').waitFor();
    await click(control);
    await ui('#watchAction[data-ready=true]').click();
    await ui('#trySwitch>summary').click();
    await ui('#watch-option').waitFor();
  }
  async function test(kind,route,metric,prediction,inline=true){
    const scope=inline?'#watchTrial':'#lab',prefix=inline?'#watch-':'#';
    const pick=async(id,filter)=>{
      const option=ui(prefix+id+' option'+filter);
      await ui(prefix+id).selectOption(await option.getAttribute('value'));
    };
    await pick('change','[value^="'+kind+'-"]');
    await pick('option','[value$="-'+route+'-'+metric+'"]');
    await click(scope+' [data-predict='+prediction+']');
    const existing=await ui(scope+' .result').count();
    const pending=page.waitForResponse(endpoint,{timeout:45000});
    await click(prefix+'test');
    const response=await pending,result=await response.json();
    assert.equal(response.status(),200,result.error);
    const expected=(result.before===result.after)===(prediction==='same')?'支持':'冲突';
    await ui(scope+' .result').nth(existing).waitFor();
    const badge=ui(scope+' .result .verdict').first();
    await badge.waitFor();
    assert.equal(await badge.textContent(),expected);
    const show=v=>typeof v==='boolean'?(v?'是':'否'):String(v);
    assert.deepEqual(await ui(scope+' .result').first().locator('.paired strong').allTextContents(),
      [show(result.before),show(result.after)]);
    return result;
  }
  const row=(result,key)=>result.rows.find(r=>r.name===key);
  const pair=(r,key)=>[row(r,key).before,row(r,key).after];
  async function save(){
    await click('#saveGesture');
    await ui('#watchReport').waitFor({state:'hidden'});
  }
  await page.goto(origin);
  await ui('#path [aria-pressed=true]').waitFor();
  await page.frameLocator('#projectArea iframe').locator('#resumeLive').waitFor({state:'attached'});
  await observe(null,path(2));
  const live=await test('message','path','frame','change');
  assert.equal(posts[0].from.reviewing,false);
  assert.deepEqual([live.before,live.after],[true,false]);
  await click('#discardGesture');
  await ui('#question').fill(draft);
  await observe(2,path(3));
  assert.equal(await ui('.shared-updates').count(),0,'放弃的观察不参与比较');
  const before=await current();
  assert.equal(before.draft,draft);
  assert.equal(posts.length,1);
  const call=await test('call','next','detail','change');
  assert.deepEqual(pair(call,'点执行路径 · 详情里的步骤'),[3,2]);
  assert.deepEqual(pair(call,'按下一步 · 详情里的步骤'),[3,3]);
  assert.deepEqual(pair(call,'按下一步 · 所选语句'),['未经过','未经过']);
  const desk=await test('focus','path','later','change');
  assert.deepEqual(pair(desk,'点执行路径 · 第一次选中的步骤'),[3,3]);
  assert.deepEqual([desk.before,desk.after],[2,1]);
  assert.deepEqual(pair(desk,'点执行路径 · 换到另一条操作再切回来时的位置'),[3,3]);
  assert.deepEqual(await current(),before);
  await save();
  await observe(2,'#next');
  const intact=await current();
  const related=ui('#pastUpdates .shared-updates');
  assert.match(await related.locator(':scope>summary').innerText(),/点执行路径/);
  assert.doesNotMatch(await related.locator(':scope>summary').innerText(),/播放控制/);
  await related.locator(':scope>summary').click();
  const shared=related.locator('.update-site').filter({hasText:'步骤详情'});
  const head=shared.locator(':scope>summary');
  await head.click();
  assert.match(await head.innerText(),/调用路径不同/);
  const entries=shared.locator('.update-pair details');
  for(const entry of await entries.all())await entry.locator('summary').click();
  const calls=await entries.locator('.target code').allTextContents();
  assert.match(calls[0],/step\(i\)/);
  assert.match(calls[1],/step\(\+d.step\)/);
  await shared.locator(':scope>details>summary').click();
  assert.match(await shared.locator(':scope>details .target code').innerText(),/inspect.*innerHTML/);
  await shared.locator('[data-prepare]').click();
  assert.match(await ui('#watch-option').inputValue(),/^detail-\d+-next-detail$/);
  assert(await ui('#watch-test').isDisabled());
  assert.equal(posts.length,3,'查阅和准备实验都不应运行副本');
  assert.deepEqual(await current(),intact);
  const detail=await test('detail','path','detail','change');
  for(const type of ['点执行路径','按下一步']){
    assert.deepEqual(pair(detail,type+' · 详情里的步骤'),[3,2]);
    assert.deepEqual(pair(detail,type+' · 选中的步骤'),[3,3]);
    assert.deepEqual(pair(detail,type+' · 提问指向的步骤'),[3,3]);
  }
  const record=await test('record','next','returned','change');
  assert.deepEqual(pair(record,'按下一步 · 第一次选中的步骤'),[3,3]);
  assert.deepEqual(pair(record,'按下一步 · 再按上一步后的位置'),[2,2]);
  assert.deepEqual([record.before,record.after],[3,2]);
  await save();
  await observe(4,'#prev');
  const reuse=await test('reuse','prev','replaced','same');
  assert.deepEqual([reuse.before,reuse.after],[false,true]);
  assert.deepEqual(pair(reuse,'按上一步 · 收到回看消息的次数'),[1,1]);
  assert.deepEqual(pair(reuse,'按上一步 · 回看画面上的提示或标题'),['登录中…','登录中…']);
  await click('#discardGesture');
  await page.setViewportSize({width:390,height:820});
  await observe(2,path(9));
  await related.locator(':scope>summary').click();
  assert.equal(await related.locator('option').count(),2);
  await related.locator('select').selectOption('1');
  await head.click();
  assert(await ui('#content').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'窄屏共用位置溢出');
  const message=await test('message','path','frame','same');
  assert.match(message.before,/不匹配/);
  assert.equal(message.after,'登录');
  assert.deepEqual(pair(message,'点执行路径 · 收到回看消息的次数'),[1,0]);
  assert.deepEqual(pair(message,'点执行路径 · 选中的步骤'),[9,9]);
  await click('#watch-results .result details summary');
  assert.match(await ui('#watch-results table').innerText(),/收到回看消息/);
  assert(await ui('#content').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'窄屏对照溢出');
  await click('#discardGesture');
  await page.setViewportSize({width:1370,height:925});
  await page.reload();
  await ui('#path [aria-pressed=true]').waitFor();
  await click('[data-view=history]');
  await ui('[data-load="1"]').waitFor();
  assert.equal(await ui('[data-load]').count(),2);
  const file=page.waitForEvent('download');
  await click('[data-export="1"]');
  const raw=readFileSync(await (await file).path(),'utf8');
  assert(!raw.includes(draft));
  const {run}=JSON.parse(raw);
  assert.deepEqual(run.results.map(r=>r.verdict),['支持','冲突']);
  assert.equal(checkedTrial(run,detail).faithful,false,'另一入口的基准不能代替本次点击');
  await click('[data-load="1"]');
  await ui('[data-self-summary]').waitFor();
  const reopened=ui('[data-self-updates] .shared-updates');
  await reopened.locator(':scope>summary').click();
  assert.match(await reopened.innerText(),/按下一步/);
  const topic=reopened.locator('.update-site').filter({hasText:'当前问题位置'});
  await topic.locator(':scope>summary').click();
  await topic.locator('[data-prepare]').click();
  assert.match(await ui('#option').inputValue(),/^topic-\d+-path-topic$/);
  assert(await ui('#test').isDisabled());
  await click('nav [data-view=live]');
  await click('#compare');
  assert.match(await ui('#content').innerText(),/记录到的调用位置不同/);
  assert.match(await ui('#content').innerText(),/点执行路径/);
  assert.match(await ui('#other option').innerText(),/按下一步/);
  await click('#dismiss');
  const i=run.steps.findIndex(s=>s.values.区域==='步骤详情');
  await click(path(i+1));
  await ui('#inspect [data-file]').filter({hasText:'多处更新'}).click();
  const uses=ui('#content .uses');
  assert.match(await uses.innerText(),/由这里调用/);
  assert.doesNotMatch(await uses.innerText(),/按下一步/);
  await click('#content [data-map]');
  const line=run.shared.line;
  await ui('#map .gm-current[data-site="'+line+'"]').waitFor();
  await click('#map .gm-rows [data-site="'+line+'"]');
  assert.equal(await ui('#editor .target').getAttribute('data-line'),String(line));
  await click('#editor [data-line="'+run.steps[i].line+'"]');
  assert.equal(await uses.locator('[data-use]').count(),2);
  await click('#dismiss');
  await click('[data-view=lab]');
  assert.deepEqual(await ui('#results .verdict').allTextContents(),['支持','冲突']);
  const restored=await test('topic','next','topic','change',false);
  assert.equal(restored.after,2);
  assert.equal(await ui('#results .result').count(),3);
  assert.equal(posts.length,8);
  await click('nav [data-view=history]');
  await click('[data-remove="0"]');
  await click('#confirm');
  await ui('[data-load="1"]').waitFor({state:'detached'});
  await click('nav [data-view=live]');
  assert.equal(await reopened.count(),0,'删除另一条保存后，不应再显示它的关联');
  for(const post of posts){
    assert.deepEqual(Object.keys(post).sort(),['action','from','optionId','version']);
    assert.deepEqual(Object.keys(post.from).sort(),['control','end','reviewing','start']);
  }
  assert(!JSON.stringify(posts).includes(draft));
  assert.deepEqual(errors,[]);
  console.log('PASS 同结果不同入口：比较、双向反查、调用/写入/回看消息的隔离改动、反例与重开复验');
}
