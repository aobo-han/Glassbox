import {esc,show} from './shared.js';
import {compareCallers} from './sites.js';

// Align by location and event, not by display value: a changed value belongs on
// the same row. A skipped storage write replaces that write; input and response
// interventions add an event before their original action.
function key(s){
  const key=s.values?.['键名'];
  const kind=s.kind==='skip'&&key!=null?(Object.hasOwn(s.values,'返回')?'read':'write'):s.kind;
  return JSON.stringify([s.file,s.line,kind,s.frame,key]);
}
function observation(s){
  return JSON.stringify([s.title,s.values,s.detail]);
}
const via=s=>Array.isArray(s.via)?s.via:[];
const chain=s=>via(s).map(v=>v.file+':'+v.line).reverse().join(' → ');
export function align(left,right){
  const a=left.map(key),b=right.map(key);
  const n=a.length,m=b.length;
  const length=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--){
    length[i][j]=a[i]===b[j]?1+length[i+1][j+1]:Math.max(length[i+1][j],length[i][j+1]);
  }
  const rows=[];
  let i=0,j=0;
  while(i<n||j<m){
    if(i<n&&j<m&&a[i]===b[j]){
      const same=observation(left[i])===observation(right[j]);
      const route=compareCallers(via(left[i]),via(right[j]));
      rows.push({i:i++,j:j++,tag:!same?'变化':route==='different'?'调用':route==='incomplete'?'缺帧':'相同',route});
    }else if(j===m||i<n&&length[i+1][j]>=length[i][j+1]){
      rows.push({i:i++,tag:'仅左'});
    }else rows.push({j:j++,tag:'仅右'});
  }
  return rows;
}

export function alignment(left,right,ids,phase='当场',original=false){
  const rows=align(left,right);
  const first=rows.findIndex(r=>r.tag!=='相同');
  const count=rows.filter(r=>r.tag!=='相同').length;
  const paths=rows.filter(r=>r.route==='different');
  const incomplete=rows.filter(r=>r.route==='incomplete').length;
  const onlyCalls=paths.length&&rows.every(r=>r.tag==='相同'||r.tag==='调用');
  const note=(paths.length?(onlyCalls?'两边记录的写入和数值相同，但':'')+
    paths.length+' 处写入记录到的调用位置不同。箭头按调用先后排列。':'')+
    (incomplete?incomplete+' 处调用位置的记录不齐，不能判断路径是否不同。':'');
  function cell(list,index,side){
    if(index==null)return '<span class="gap" aria-label="未记录到对应步骤">—</span>';
    const s=list[index];
    const target=ids?`data-compare="${ids[side]}:${index}"`:
      `data-file="${esc(s.file)}" data-at="${s.line}" data-proof="${original&&!side?'原操作':esc(phase)}:${side}:${index}"`;
    const values=Object.entries(s.values||{}).map(([k,v])=>k+'：'+show(v)).join(' · ');
    const via=chain(s);
    return `<button ${target}><b>${index+1} · ${esc(s.title)}</b>
      <small>${via?esc(via)+' → ':''}${esc(s.file)}:${s.line}</small><span>${esc(values||s.detail)}</span></button>`;
  }
  return `<div class="alignment">
    ${original?'<p>未保存基准副本的步骤。左边用原操作作参照，路径差异按这两列计算。</p>':''}
    <p>${onlyCalls?'':first<0?'采集的步骤与数值一致。':`最早可见的差异在第 ${first+1} 行，共 ${count} 行不同。`}${note}
      按代码位置和事件顺序对齐，空位表示没有匹配步骤。</p>
    ${first<0?'':`<label><input type="checkbox" ${ids?'':'checked'}> 只看差异</label>`}
    <div class="match headings"><b>${ids?'当前操作':original?'原操作':'基准副本'}</b><span></span><b>${ids?'另一条操作':'改动副本'}</b></div>
    ${rows.map(({i,j,tag})=>`<div class="match ${tag==='相同'?'same':'changed'}">
      ${cell(left,i,0)}<em>${tag}</em>${cell(right,j,1)}</div>`).join('')}
  </div>`;
}
export function experimentTrace(r,run){
  if(!r.faithful||!r.steps?.length)return '';
  const group=(caption,a,b,phase,original=false)=>`<details class="pathdiff"><summary>${caption} · ${a.length} / ${b.length} 步</summary>${alignment(a,b,null,phase,original)}</details>`;
  return group('比较执行路径',r.baseline??run.steps,r.steps,'当场',r.baseline==null)+
    (r.reopened?group('重新打开后',r.reopened.baseline,r.reopened.variant,'重开后'):'')+
    (r.followup?group('重开后再选一次',r.followup.baseline,r.followup.variant,'重开再选后'):'');
}
