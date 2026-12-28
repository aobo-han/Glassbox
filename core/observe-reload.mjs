import {randomUUID} from 'node:crypto';

// Run in the test page. Take a snapshot *before* a possible removal. Neither
// values nor the list of keys leave the browser. The short-lived fingerprints
// are for matching trials only: they must never be attached to a report.
function witness({storage,key,token,remove}){
  if(window!==top)return;
  const area=window[storage],value=area.getItem(key);
  const contents=[localStorage,sessionStorage].map(store=>
    Object.keys(store).sort().map(name=>[name,store.getItem(name)]));
  const hash=async input=>Array.from(new Uint8Array(
    await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))));
  if(remove)area.removeItem(key);
  const absent=area.getItem(key)===null;
  const reading=Promise.all([hash(JSON.stringify(contents)),value===null?null:hash(value)])
    .then(([all,item])=>({all,item,absent}));
  if(!token)return reading;
  Object.defineProperty(window,token,{value:reading});
}

export const inspectStorage=(page,target)=>page.evaluate(witness,target);

// Make the *only* intervention in the next document, after any pagehide
// writes but before application startup. Check what was really there and
// whether removal succeeded, even if the app then creates a default value.
export async function refresh(page,target,remove,snapshot){
  const token=randomUUID();
  await page.addInitScript(witness,{...target,token,remove});
  await page.reload({waitUntil:'domcontentloaded',timeout:10000});
  await page.waitForTimeout(500);
  const entry=await page.evaluate(token=>window[token],token);
  return {entry,view:await page.evaluate(snapshot,true)};
}

const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// A different number of storage keys is an expected consequence of removal,
// not a visible difference. Compare only observable page properties.
const fields={text:'文字',heads:'标题',semantic:'控件状态',paint:'颜色',path:'页面路径'};
const differences=(a,b)=>Object.keys(fields).filter(k=>!equal(a[k],b[k])).map(k=>fields[k]);
function describe(run){
  const view=run.reload?.view;
  if(!view)return '刷新未完成';
  const changes=differences(run.after,view);
  if(!changes.length)return '与点击后相同';
  if(!differences(run.before,view).length)return '回到点击前的显示';
  return changes.join('、')+'与点击后不同';
}

export function reloadReport(target,keep,trace,remove,repeat){
  const runs=[keep,trace,remove,repeat];
  const matches=field=>runs.every(run=>equal(field(run),field(keep)));
  const changed=r=>r.stored?.item!=null&&!equal(r.initial?.item,r.stored.item);
  const updated=runs.every(changed);
  const removed=[remove,repeat].every(r=>r.reload?.entry?.item!=null&&r.reload.entry.absent);
  const retained=[keep,trace].every(r=>r.reload?.entry?.absent===false);
  let reason;
  if(runs.some(r=>r.errors.length||r.reloadErrors))reason='运行时页面出现错误';
  else if(runs.some(r=>!r.reload?.entry))reason='未取得完整的刷新记录';
  else if(!matches(r=>[r.before,r.initial]))reason='点击前的页面或存储不一致';
  else if(!matches(r=>[r.after,r.stored,r.requests]))reason='点击后的结果不能稳定复现';
  else if(!updated)reason='点击前后未观察到该键被新增或更新';
  else if(!runs.every(r=>equal(r.stored.all,r.reload.entry.all)))reason='刷新开始前存储又发生变化';
  else if(!removed||!retained)reason='未能确认目标键按计划保留或移除';
  else if(differences(keep.reload.view,trace.reload.view).length||
    differences(remove.reload.view,repeat.reload.view).length)reason='同组刷新后的页面不能稳定复现';
  const changes=reason?[]:differences(keep.reload.view,remove.reload.view);
  const verdict=reason?'inconclusive':changes.length?'different':'same';
  const keptView=describe(keep),removedView=describe(remove);
  const experiment={kind:'reload',...target,verdict,updated,removed,retained,keptView,removedView,changes,reason};
  const conclusion=reason?'证据不足：'+reason+'，不能判断该键是否影响刷新后的页面。':
    changes.length?'两组刷新后不同：'+changes.join('、')+'。本次对照支持该键影响页面显示。':
      '两组刷新后相同。本次未观察到显示差异，不能据此排除其他影响。';
  const text=['刷新对照 · '+target.storage+' 的键「'+target.key+'」',
    'A 保留该键：'+keptView+'；B 只移除该键：'+removedView+'。',
    conclusion,'每组两次，仅比较刷新后 500 毫秒时的页面；刷新不等于关闭浏览器后重开。'].join('\n');
  return {experiment,text};
}
