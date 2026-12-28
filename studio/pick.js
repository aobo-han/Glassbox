import {$,esc,show,toast,modal} from './shared.js';
import {inspect} from './visual.js';

// Group final writes to an original page element, not a source line or a
// text label. Show other activity in that run without assuming dependence.
function atPlace({run,runs,project},index){
  const place=run?.replay?.places?.[index];
  if(place?.at==null)return [];
  const rows=[],seen=new Set();
  for(const item of [run,...runs]){
    if(item.projectId!==project.id||item.version!==project.version||seen.has(item.id)||item.replay?.over)continue;
    seen.add(item.id);
    const key=Object.keys(item.replay?.places||{}).find(k=>item.replay.places[k].at===place.at);
    if(key==null||!item.replay.marks[key]||item.steps[key]?.kind!=='dom')continue;
    const text=item.replay.places[key].text;
    rows.push({item,at:+key,text,same:text===place.text});
  }
  return rows;
}

// A reading can recur even when the caller or the writing statement
// changes. Never choose between multiple reads at the same site by order.
export function relatedReads(context,result){
  const option=context.run.options.find(o=>o.id===result.optionId);
  if(option?.read==null||result.verdict==='证据不足'||result.readValue==null)return [];
  const read=context.run.replay.reads.find(r=>'read-'+r.id===option.condition);
  if(!read?.column)return [];
  const unique=({item,at})=>{
    const matches=item.steps.flatMap((s,i)=>i<at&&s.kind==='read'&&s.file===read.file&&
      s.line===read.line&&s.values.键名===read.key?[i]:[]);
    return matches.length===1&&item.replay.reads?.find(r=>r.id===matches[0]&&r.value===read.value&&r.column===read.column);
  };
  const [here,...others]=atPlace(context,option.target);
  if(!here||here.item!==context.run||!unique(here))return [];
  return others.flatMap(row=>{
    const reading=unique(row);
    if(!reading)return [];
    const option=row.item.options.find(o=>o.target===row.at&&o.condition==='read-'+reading.id);
    const prior=option&&row.item.results.find(r=>r.optionId===option.id&&r.readValue===result.readValue);
    return [{...row,reading,prior}];
  });
}

function comparePlace(project,rows){
  const same=rows.filter(row=>row.same).length;
  const body=rows.map(({item,at,same,text},i)=>{
    const link=(n,text)=>`<button data-evidence="${i}:${n}">${esc(text)}<small>第 ${n+1} 步 · ${esc(item.steps[n].file)}:${item.steps[n].line}</small></button>`;
    const events=kind=>item.steps.flatMap((s,n)=>{
      if(s.kind!==kind)return [];
      const v=s.values;
      return [link(n,'「'+v.键名+'」'+(kind==='read'?v.读到:v.之前+' → '+v.之后))];
    }).join('')||'未记录到';
    const s=item.steps[at];
    return `<tr data-same="${same}"><td>${i?'':'当前 · '}${esc(item.title)}
      <small>${esc(new Date(item.time).toLocaleString('zh-CN',{hour12:false}))}</small></td>
      <td>${link(at,show(text))}<small>${esc(s.title)}</small></td>
      <td>${events('read')}</td><td>${events('write')}</td></tr>`;
  }).join('');
  modal('哪些操作写过这里？',`<section id="placeHistory">
    <p>同版记录里有 ${rows.length} 次操作写过这个元素，合并空白后，${same} 次最后的文字与当前相同。后两列是各次操作中记录到的本地读写，未必决定了这处文字。</p>
    ${same>1&&same<rows.length?'<label><input type="checkbox"> 只看最后文字相同的操作</label>':''}
    <table><thead><tr><th>操作</th><th>这里的文字</th><th>读取</th><th>写入</th></tr></thead><tbody>${body}</tbody></table>
    <p>点实测值可核对那一步，不会重放，也不会切换现场。</p>
    <div id="placeProof" tabindex="-1"></div></section>`,'wide');
  const table=$('placeHistory');
  table.onchange=e=>{
    for(const row of table.querySelectorAll('[data-same=false]'))row.hidden=e.target.checked;
    $('placeProof').replaceChildren();
  };
  table.onclick=e=>{
    const hit=e.target.closest('[data-evidence]');
    if(!hit)return;
    const [i,n]=hit.dataset.evidence.split(':').map(Number),{item}=rows[i];
    const proof=$('placeProof');
    proof.innerHTML='<b>'+esc(item.title)+'</b>'+inspect(project,item,n,false);
    proof.focus({preventScroll:true});
    proof.scrollIntoView({block:'nearest'});
  };
}

// The parent receives the gesture. No synthetic click or focus is sent into
// the work itself. DOM identities never cross the private message channel.
export function enablePicker(state,select){
  const trigger=$('pickChange');
  let ticket=0,overlay,hits;
  function cancel(){
    ticket++;
    overlay?.remove();overlay=null;
    trigger.setAttribute('aria-pressed','false');
    trigger.textContent='点选变化';
  }
  function reset(message){
    if(message&&(overlay||hits))toast(message);
    cancel();hits=null;
    document.querySelector('.pick-evidence')?.remove();
    const {instance,run}=state();
    trigger.hidden=!instance?.pick;
    trigger.disabled=!instance?.pickSurface?.(run);
    trigger.title=trigger.disabled?message||'只能点选最新操作对应的现场。':'从作品里点选，查看这次更新的代码';
  }
  function show(focus){
    const context=state(),rows=atPlace(context,focus);
    if(rows.length>1){
      const compare=document.createElement('button');
      compare.id='whereElse';compare.className='quiet';
      compare.textContent='哪些操作写过这里？ · '+rows.length+' 次';
      compare.onclick=()=>comparePlace(context.project,rows);
      $('inspect').prepend(compare);
    }
    const {run,instance}=context;
    const picked=hits?.run===run&&hits.indices.includes(focus);
    const canTest=instance?.aim&&!run?.replay?.over&&run?.replay?.marks?.[focus]&&
      (run.options.some(o=>o.target==null)||run.replay.reads?.some(r=>r.id<focus));
    // A saved step can start a new question, even if the current frame
    // is showing another state. Never present this as a hit on that frame.
    if(!picked&&!canTest)return;
    const {indices,ancestor,keyboard}=picked?hits:{};
    const list=document.createElement('div');
    list.className='pick-evidence';
    list.textContent=!picked?'以这次操作记录的文字为准。':keyboard?'这次记录的页面变化':(ancestor?'点中位置的外层元素':'这个元素')+
      '在本次记录中有 '+indices.length+' 处写入。'+(ancestor?'无法据此确定内部文字由哪一行生成。':'');
    if(indices?.length>1){
      const options=document.createElement('div');
      options.innerHTML=indices.map(i=>`<button data-pick-index="${i}" aria-pressed="${i===focus}">第 ${i+1} 步 · ${esc(run.steps[i].title)}</button>`).join('');
      options.onclick=e=>{
        const button=e.target.closest('button');
        if(button)select(Number(button.dataset.pickIndex));
      };
      list.append(options);
    }
    if(!ancestor&&canTest){
      const test=document.createElement('button');
      test.dataset.testText=focus;
      test.textContent=picked?'用这处文字做对照':'用记录里的文字做对照';
      list.append(test);
    }
    $('inspect').prepend(list);
  }
  trigger.onclick=()=>{
    if(overlay){cancel();return}
    const {instance,run}=state(),frame=instance?.pickSurface?.(run);
    if(!frame||!run)return toast('请在作品里完成一次操作，选择最新记录后再点选。');
    reset();
    const t=ticket;
    trigger.setAttribute('aria-pressed','true');
    trigger.textContent='取消点选';
    const cover=overlay=document.createElement('button');
    cover.id='pickOverlay';
    cover.setAttribute('aria-label','点击作品里的变化，或按回车查看这次的页面更新。Esc 取消。');
    cover.onclick=async e=>{
      e.stopPropagation();
      const rect=frame.getBoundingClientRect(),keyboard=e.detail===0;
      try{
        if(frame!==instance.pickSurface(run))throw Error('现场已变化，请重新操作后点选。');
        const result=keyboard?{indices:run.steps.flatMap((s,i)=>s.kind==='dom'?[i]:[])}:
          await instance.pick(run,(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);
        if(t!==ticket||state().run!==run||state().instance!==instance)return;
        const indices=result.indices.filter(i=>Number.isInteger(i)&&run.steps[i]?.kind==='dom');
        if(!indices.length)return toast(keyboard?'这次没有记录到页面写入。':'这次没有记录到这个位置的写入，不能据此判断其他代码有没有运行。');
        hits={...result,run,indices,keyboard};
        select(indices.at(-1));
      }catch(error){if(t===ticket)toast(error.message)}
      finally{if(t===ticket){cancel();trigger.focus({preventScroll:true})}}
    };
    $('projectArea').append(cover);
    cover.focus({preventScroll:true});
    toast('点一下变化的位置，回车列出本次页面更新，Esc 取消。');
  };
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&overlay){
      e.preventDefault();e.stopImmediatePropagation();cancel();trigger.focus();
    }
  },true);
  return {cancel,reset,show};
}
