import {experimentTrace} from './alignment.js';
import {$,icon,esc,show,modal} from './shared.js';
import {decide,evidenceOption} from './records.js';
import {trialLocations} from './sites.js';
import {entries,controls,follow,positionTrial} from './step-trial.js';

function switchIntro(run){
  const {start,end}=run.from;
  const buttons=entries(run.from).map(k=>controls[k]);
  return '用漫屿示例从第 '+start+' 步切到第 '+end+' 步。'+(run.from.reviewing?'起点正在回看。':
    '起点在现场，副本不复制表单。')+(buttons.length===2?
    '除了你刚才的“'+buttons[0]+'”，还会在副本试“'+buttons[1]+'”。选一个入口作预测，看看另一种做法会不会也受影响。':
    '先选一个位置，猜猜它还会不会跟着切换。');
}

// A work can literally print our placeholder for an empty string. Keep
// the distinction visible wherever the two measured values are compared.
function pairValues(a,b){
  const pair=[show(a),show(b)];
  if(pair[0]!==pair[1]||a===b)return pair;
  return [a,b].map(v=>typeof v==='string'?JSON.stringify(v):show(v));
}

// Keep the statement about this line separate from the verdict about the
// selected outcome. A line can appear in both traces without being changed.
export function sourceTrials(trials){
  if(!trials.length)return '';
  const selected=trial=>trial.entries.some(e=>e.tested);
  const tested=trials.filter(selected);
  const judged=tested.filter(t=>t.result.faithful===true&&['支持','冲突'].includes(t.result.verdict));
  const changed=judged.filter(({result:r})=>String(r.before)!==String(r.after)).length;
  const article=({run,result:r,entries},i)=>{
    const [a,b]=pairValues(r.before,r.after);
    const testedHere=selected(trials[i]);
    const role=testedHere?'选作改动':entries.some(e=>e.kind==='condition'||e.step?.kind==='skip'&&!e.caller)?
      '保持的条件':'相关记录';
    const lines=entries.map(e=>{
      if(e.kind==='condition')return esc(e.name)+' · 实验条件';
      const side=esc(e.phase)+' · '+e.side;
      const key=(e.kind==='cell'?'cell':e.phase)+':'+(e.side==='基准'?0:1)+':'+e.index;
      const link=label=>`<button class="proof-link" data-reveal-trial="${i}" data-proof="${esc(key)}">${label}</button>`;
      if(e.kind==='cell'){
        const row=r.rows[e.index];
        const pair=pairValues(row.before,row.after);
        return link(side+' · '+esc(e.name)+'：'+esc(pair[e.side==='基准'?0:1]));
      }
      const step=e.step;
      const values=Object.entries(step.values||{}).map(([k,v])=>esc(k)+'：'+esc(show(v))).join(' · ');
      const label=side+' · 第 '+(e.index+1)+' 步 '+(e.caller?'调用 → ':'')+esc(step.title)+(values?' · '+values:'');
      return r.faithful&&r.steps?.length?link(label):label;
    });
    const label=r.label+(r.readValue!=null?' 为 '+r.readValue:'');
    const values=r.faithful===true?esc(a)+' → '+esc(b):'未能核对两边的结果';
    const prediction=r.expected==='change'?'会改变':'保持不变';
    return `<article data-tested-here="${testedHere}">
      <strong>${role} · ${esc(run.title)}</strong> · ${esc(label)}
      <div>${esc(r.metric)}：${values} · 预测${prediction} · 本次判定：${esc(r.verdict)}</div>
      ${entries.every(e=>e.kind==='condition')?'<small>只记录了实验条件，不能据此判断这行有没有执行。</small>':''}
      <ul>${lines.map(line=>'<li>'+line+'</li>').join('')}</ul>
      <button class="quiet" data-open-trial="${i}">回到这次实验 ${icon('arrow',14)}</button>
    </article>`;
  };
  return `<section id="sourceTrials"><h3>涉及这行的实验 · ${trials.length} 次</h3>
    <small>${tested.length?'选这行做改动 '+tested.length+' 次：所看结果改变 '+changed+' 次，相同 '+(judged.length-changed)+' 次'+
      (tested.length>judged.length?'，证据不足 '+(tested.length-judged.length)+' 次':'')+'。':'没有记录到直接选这行做改动的实验。'}</small>
    ${tested.length&&tested.length<trials.length?'<label><input type="checkbox" data-tested-filter> 只看选这行做改动的实验</label>':''}
    ${trials.map(article).join('')}</section>`;
}
function missingTrialSites(project,run,result){
  if(result.verdict!=='证据不足')return '';
  const sites=trialLocations(project,run,result).filter(e=>e.kind==='condition');
  if(!sites.length)return '';
  return '<p>原定条件：'+sites.map(({file,line,name})=>
    `<button data-file="${esc(file)}" data-at="${line}">${esc(name)} · ${esc(file)}:${line}</button>`).join(' ')+'</p>';
}
function conditionTable(r){
  const {fixed,extra,original,previous}=r.conditions;
  const site=f=>`<button data-file="${esc(f.file)}" data-at="${f.line}">${esc(f.name)} · ${esc(f.file)}:${f.line}</button>`;
  const first=pairValues(original,previous),second=pairValues(r.before,r.after);
  return `<section data-conditions>
    <p>固定项：${site(fixed)}<br>试验项：${site(extra)}</p>
    <table><thead><tr><th>固定项</th><th>试验项不改</th><th>试验项改动</th></tr></thead>
      <tbody><tr><td>不改</td><td>${esc(first[0])}</td><td>${esc(first[1])}</td></tr>
      <tr><td>改动 · 本次判定</td><td>${esc(second[0])}</td><td>${esc(second[1])}</td></tr></tbody>
    </table></section>`;
}
function resultRows(r,index,busy){
  if(r.conditions)return conditionTable(r);
  if(!r.rows?.length)return '';
  const cell=(value,site,key)=>esc(show(value))+(site?.file&&Number.isInteger(site.line)?
    `<button data-file="${esc(site.file)}" data-at="${site.line}" data-proof="cell:${key}">${esc(site.file)}:${site.line}</button>`:'');
  const table=`<table><thead><tr><th>观察项</th><th>基准</th><th>改动</th></tr></thead><tbody>${r.rows.map((v,n)=>{
    const [a,b]=pairValues(v.before,v.after);
    const test=v.restore&&r.faithful&&r.pair?
      `<button class="quiet" data-restore-calc="${index}:${n}" ${busy?'disabled':''}>只把这次返回改回 ${esc(v.restore.value)}</button>`:'';
    return `<tr><td>${esc(v.name)}${test}</td><td>${cell(a,v.left,n+':0')}</td><td class="${v.before!==v.after?'diff':''}">${cell(b,v.right,n+':1')}</td></tr>`;
  }).join('')}</tbody></table>`;
  if(!r.effects?.length)return table;
  return r.effects.map(effect=>'<p>'+esc(effect)+'</p>').join('')+
    '<details><summary>逐项核对两边的实测值</summary>'+table+'</details>';
}

// Re-evaluate a saved pair entirely in this tab. No application replay,
// new measurement, or upload of an imported project's values.
export function checkDecision(run,index,openOther){
  const r=run.results[index];
  if(!r)return;
  const option=evidenceOption(run,r.optionId);
  const predict=p=>p==='change'?'会改变':'保持不变';
  const opposite=r.expected==='change'?'same':'change';
  const proof={};
  const verdict=decide(option,r.expected,r,v=>Object.assign(proof,v));
  const reason=proof.gap||('两边的实测值'+(proof.changed?'不同':'相同')+'，与原预测'+(proof.matches?'相符':'不符'));
  const agree=verdict===r.verdict;
  const [before,after]=pairValues(r.before,r.after);
  const earlier=run.results.find((s,i)=>i!==index&&s.optionId===r.optionId&&s.readValue===r.readValue&&
    s.expected===opposite&&s.label===r.label&&s.metric===r.metric&&s.faithful===true&&
    s.before===r.before&&s.after===r.after&&s.verdict===decide(option,s.expected,s));
  const canTry=agree&&option&&['same','change'].includes(r.expected);
  modal('工作台为什么这样判？',`<section id="decisionReview">
    <p>${esc(r.label)}${r.readValue!=null?' 为 '+esc(r.readValue):''} · ${esc(r.metric)}</p>
    <div class="paired"><div>基准实测<strong>${esc(before)}</strong></div>${icon('arrow',18)}
      <div>改动实测<strong>${esc(after)}</strong></div></div>
    <p>原预测「${predict(r.expected)}」，原判定「${esc(r.verdict)}」。${esc(reason)}。<br>
      本页重算：<b>${verdict}</b>。${agree?'':'与原判定不一致，保留原记录。'}</p>
    ${canTry?`<button class="outline" id="reversePrediction">只换预测为「${predict(opposite)}」</button>
      <p id="alternativeVerdict" role="status">沿用上面两个值，只调用判定函数，不重跑作品。</p>`:''}
    ${earlier&&canTry&&!proof.gap?'<button id="otherPrediction">查看同条件、同实测值的另一次预测</button>':''}
    <h3>本页使用的判定函数 · studio/records.js</h3>
    <pre>${esc(decide.toString())}</pre></section>`,'wide');
  if(canTry)$('reversePrediction').onclick=()=>{
    const next=decide(option,opposite,r);
    $('alternativeVerdict').textContent='换成「'+predict(opposite)+'」后：'+next+'。'+
      (proof.gap?'换预测不能补齐证据。':'仍然使用上面两项实测值。');
  };
  if($('otherPrediction'))$('otherPrediction').onclick=()=>openOther(run,earlier);
}

function linkedRead(result,related,busy){
  if(result.readValue==null||!related)return '';
  const links=related(result);
  if(!links.length)return '';
  return `<details data-linked-read><summary>同一次改动，其他操作会怎样？ · ${links.length} 次</summary>
    <p>这些操作在同一处代码读同一个键，原值相同，也写过这个位置。这里只对照把读值改成 ${esc(result.readValue)} 的实验。</p>
    <table><thead><tr><th>操作</th><th>原文字</th><th>改变读值后</th></tr></thead><tbody>
    <tr><td>当前</td><td>${esc(show(result.before))}</td><td>${esc(show(result.after))}</td></tr>
    ${links.map(({item,text,reading,prior})=>`<tr><td>${esc(item.title)}
      <small>${esc(new Date(item.time).toLocaleTimeString('zh-CN',{hour12:false}))} · 第 ${reading.id+1} 步读取</small></td>
      <td>${esc(show(text))}</td>
      <td>${prior?prior.verdict==='证据不足'?'证据不足':esc(show(prior.after)):'还没试过'}
        <button class="quiet" data-from-result="${result.time}" data-try-other="${esc(item.id)}" ${busy?'disabled':''}>带到这条记录</button></td></tr>`).join('')}
    </tbody></table><p>只预填相同的读值。切换后可以先预测，再决定是否运行。</p>
  </details>`;
}

function tryAlone(run,result,busy){
  const option=run.options.find(o=>o.id===result.optionId);
  if(!option)return '';
  const links=[];
  const add=(data,name)=>links.push(`<button class="quiet" ${data} ${busy?'disabled':''}>${esc(name)}</button>`);
  if(result.factor.kind==='field'){
    for(const other of run.options){
      if(other.target===option.target&&other.when==='now'&&result.factor.others?.includes(other.condition))
        add('data-try-alone="'+esc(other.id)+'"',other.label);
    }
  }else if(option.calculation){
    const {readId,pair,restore}=option.calculation;
    const i=run.results.findIndex(r=>r.optionId===readId&&r.pair===pair);
    run.results[i]?.rows?.forEach(({restore:c},n)=>{
      if(c&&c.ordinal!==restore.ordinal)
        add('data-restore-calc="'+i+':'+n+'"',c.file+':'+c.line+':'+c.column+' 返回 '+c.result+' → '+c.value);
    });
  }
  return links.length?`<div class="conditional-choices"><p>想知道两项一起改会怎样？先从相同起点单独试另一项。</p>${links.join('')}</div>`:'';
}
function conditionalButtons(run,result,index,busy,alternatives){
  const peers=result.factor&&alternatives?.(run,result);
  if(!peers)return '';
  if(!peers.length)return tryAlone(run,result,busy);
  return `<div class="conditional-choices"><p>保持「${esc(result.factor.name)}」这项改动，再试另一项呢？</p>
    ${peers.map(other=>`<button class="outline" data-with-condition="${index}:${run.results.indexOf(other)}"
      ${busy?'disabled':''}>再试：${esc(other.factor.name)}</button>`).join('')}</div>`;
}

export function renderLab(run,proposal,busy,project,root=$('lab'),related,alternatives){
  const checking=run?.projectId==='self'&&run.action==='prediction';
  const gesture=run?.projectId==='self'&&run.action==='gesture';
  const opts=run?.options||[],inline=root.id!=='lab',prefix=inline?'watch-':'';
  if(gesture&&!opts.length){
    root.innerHTML='<h1>对照实验</h1><p>这次点击只记录了工作台的页面变化，没有可重放的副本。可以再观察一次不同的点击，保存后比较两次记录。</p><button data-go="live">回到现场</button>';
    return;
  }
  const results=run?.results||[];
  const option=opts.find(o=>o.id===proposal.id)||opts[0];
  const calc=option?.calculation;
  const under=option?.under;
  const numeric=option?.read!=null&&option?.target!=null;
  const valid=value=>Number.isSafeInteger(Number(value))&&String(Number(value))===value&&value!==option.read;
  const changes=opts.filter((o,i)=>opts.findIndex(a=>o.label===a.label)===i);
  const metrics=opts.filter(o=>o.label===option?.label);
  const p=proposal.expected;
  const needsValue=numeric&&!valid(proposal.readValue);
  const disabled=!p||busy||needsValue;
  const change=p==='change';
  const site=gesture&&project.switchSites.find(s=>s.file===option.file&&s.line===option.line&&s.kind===option.kind);
  const code=site?project.sources[site.file].slice(site.start,site.end):'';
  const cue=site&&positionTrial(site.kind)?
    '源码在这里记了两个位置。第一次只更新'+(site.kind==='focus'?'操作里的 run.focus':'工作台的 focus')+
      '。恢复正常代码后，分别试两种后续操作：再'+controls[follow(run.from)]+'，或换到另一条记录再切回来。原句：':
    (site&&['message','reuse'].includes(site.kind)?'这是根据源码提出的猜想，原点击没有跟踪作品内部。':'')+'副本只跳过这句：';
  root.innerHTML=`${inline?'':'<h1>对照实验</h1>'}
    <p>${project.offline?'保存时的实验记录 · '+esc(run?.title)+'。可以核对当时的预测、实测值与源码。重新实验需要另开现场。':under?'先复验两次单项改动，再保持其中一项，检验另一项的效果。':calc?'先核对上次的两个副本，再以改过读值的那一边为基准，单独试一次计算。':gesture?switchIntro(run):checking?'原实验在判断登录行为。这一次只换掉原来的预测，观察它会影响判定，还是也会影响登录结果。':run?.recorded?'这是项目采集时已完成的独立对照。先作预测，再查看当时的两份实测记录。':'保留原现场，用两份副本验证一次改动。'}</p>
    ${project.offline?`<button class="outline" data-go="live">${results.length?'回看这次操作':'这条操作没有已保存的实验 · 返回记录'}</button>`:
    !option?`<div class="empty">这次操作没有可单独改变的条件。${run?.projectId==='journey'?'先点一颗爱心，再观察保存的作用。':'先在作品中完成一次可记录的操作。'}<p><button data-go="live">回到现场 ${icon('arrow')}</button></p></div>`:
    `<div class="trial">
     <div class="settings">
     <label>只改一项<select aria-label="选择改动" id="${prefix}change">${changes.map(o=>`<option value="${esc(o.id)}" ${o.label===option.label?'selected':''}>${esc(o.label)}</option>`).join('')}</select></label>
     <label>观察什么<select aria-label="选择实验" id="${prefix}option">${metrics.map(o=>`<option value="${esc(o.id)}" ${o===option?'selected':''}>${esc(o.metric)}</option>`).join('')}</select></label>
     </div>
     ${proposal.previous?`<p>从「${esc(proposal.previous)}」带来的改动。现在试的是「${esc(run.title)}」。</p>`:''}
     ${numeric?`<label class="replacement">原来读到 ${esc(option.read)}，这次暂时换成
       <input id="readValue" maxlength="17" inputmode="numeric" value="${esc(proposal.readValue)}"
         placeholder="填另一个整数" aria-describedby="readHint" ${busy?'disabled':''}></label>
       <small id="readHint">只替换这一次读取的返回值，其他读取和保存照常执行。</small>`:''}
     ${under?`<p>${under.fixed.context?esc(under.fixed.context)+'。':'只换事件处理前的控件值，不模拟逐个输入。'}
       两边都保持「${esc(under.fixed.name)}」。只在右边再试「${esc(under.extra.name)}」。</p>`:
       calc?`<p>两边都读到 ${esc(calc.readValue)}。如果只让 <button data-file="${esc(option.file)}" data-at="${option.line}">${esc(option.file)}:${option.line}</button> 这次计算把 ${esc(calc.restore.result)} 换成 ${esc(calc.restore.value)} 交给后续代码，${calc.key!=null?'结束时「'+esc(calc.key)+'」的存储值':'选中的文字'}会改变吗？</p>
       ${metrics.length>1?'<p>这次计算之后还写过本地存储。可以在「观察什么」里换一项，分别预测。</p>':''}`:
       option.target!=null?`<p>你选的是「${esc(show(run.replay?.places?.[option.target]?.text??run.steps[option.target].values.之后))}」。${option.when.startsWith('select')?'两边重开后，只重复这次下拉选择。':'比较两边这个位置的文字。'} <button data-file="${esc(run.steps[option.target].file)}" data-at="${run.steps[option.target].line}">查看原写入</button></p>`:''}
     ${site?`<p>${esc(cue)}<code>${esc(code)}</code></p>`:''}
     <div class="fieldname">${proposal.agent?'模型预测，可修改':'你的预测'} · ${esc(option.metric)}${option.before!=null?'（原来：'+esc(option.before)+'）':''}</div>
     <div class="choices"><button data-predict="change" aria-pressed="${change}">${icon('swap')} 会改变</button><button data-predict="same" aria-pressed="${p==='same'}">保持不变</button></div>
     <p class="prediction-hint">${needsValue?'填好读值后，再为这个值选择预测。':p?`如果改动后指标${change?'仍然相同':'发生变化'}，就推翻这项预测。`:'先选一个预测，再运行。结果相反也会保留。'}</p>
     <button class="primary" id="${prefix}test" ${disabled?'disabled':''}>${icon('play',14)} ${run.recorded?'揭晓实测结果':busy?'副本运行中…':'运行对照'}</button>
     ${proposal.agent?`<button class="outline" id="testReview" ${disabled?'disabled':''}>${icon('spark')} ${run.recorded?'揭晓':'运行'}并让 Codex 复核</button>`:''}
    </div>`}
    <div id="${prefix}results">${results.map((r,i)=>{
      const [a,b]=pairValues(r.before,r.after);
      return `<details class="result" ${i===0?'open':''}>
      <summary>${checking?'本次预测：':''}<span class="verdict ${r.verdict==='支持'?'yes':'no'}">${esc(r.verdict)}</span> ${esc(r.label)}${r.readValue!=null?' 为 '+esc(r.readValue):''} · ${esc(r.metric)}</summary>
      <p>运行前预测：${esc(r.metric)}${r.expected==='change'?'会改变':'保持不变'}。${r.verdict==='证据不足'?'未能复现基准或缺少指标，不能判断。':r.verdict==='支持'?'实测符合这项预测。':'结果与预测相反，请以实测为准。'}</p>
      <div class="paired"><div>基准副本<strong>${esc(a)}</strong></div>${icon('arrow',21)}<div>改动副本<strong>${esc(b)}</strong></div></div>
      <p>${esc(r.detail)}</p>
      ${missingTrialSites(project,run,r)}
      ${resultRows(r,i,busy)}
      ${conditionalButtons(run,r,i,busy,alternatives)}
      ${linkedRead(r,related,busy)}
      ${experimentTrace(r,run)}
      ${inline?'':project.offline&&!evidenceOption(run,r.optionId)?'<p>旧记录缺少原始实验条件，只显示当时的判定，无法重算。</p>':`<button data-check-decision="${i}">用这两个值重算判定</button>`}
      ${run.projectId==='game'?`<button data-replay="${i}">并排回放 ${icon('play',14)}</button>`:''}
      ${run.projectId==='manyu'?`<button data-explain-verdict="${i}">${icon('inspect')} Glassbox 怎样得出这个判定？</button>`:''}
      ${inline?'':`<button data-askresult="${i}">${icon('spark')} 追问这次结果</button>`}
    </details>`}).join('')}</div>`;
  root.querySelectorAll('select').forEach(el=>el.disabled=busy);
  const predictions=root.querySelectorAll('.choices button');
  predictions.forEach(el=>el.disabled=busy||needsValue);
  if(numeric){
    const input=root.querySelector('#readValue');
    input.oninput=()=>{
      if(proposal.readValue===input.value)return;
      proposal.readValue=input.value;
      // An answer about returning 191 is not a prediction about 190.
      proposal.expected=undefined;
      proposal.origin=undefined;
      const ok=valid(input.value);
      root.querySelector('#readHint').textContent=ok?'只替换这一次读取的返回值，其他读取和保存照常执行。':'请填写不同于原值的整数。';
      input.setAttribute('aria-invalid',!ok);
      for(const el of predictions){
        el.disabled=busy||!ok;
        el.setAttribute('aria-pressed','false');
      }
      root.querySelector('.prediction-hint').textContent=ok?'请为这个读值选择预测。':'填好读值后，再为这个值选择预测。';
      for(const b of root.querySelectorAll('#test,#testReview'))b.disabled=true;
    };
  }
}
