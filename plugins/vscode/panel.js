const vscode=acquireVsCodeApi();
const $=id=>document.getElementById(id);
const el=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node};
let serial,data,catalog,projectKey,mode,index,trusted,busy,model,pending,received,id,held,expanded;
const memories=new Map(),drafts=new Map();
const post=(type,extra={})=>vscode.postMessage({type,serial,mode,...extra});
const jump=(target,inspect=false,from)=>post('jump',{file:target.file,line:target.line??target.focus,column:target.column,inspect,from});
const suggest={explain:'请带我讲清这段代码。',practice:'请根据当前代码向我提一个问题。',recap:'给我一分钟复述提纲。'};
const studyButtons=document.querySelectorAll('#study nav button');
function protect(){
  if(!data)return;
  const value=!!(mode!=='explain'||busy||$('answer').textContent||$('follow').value||$('draft').value);
  $('paused').hidden=!value||!$('track').checked;
  if(value!==held){held=value;post('hold',{value})}
}
function controls(m){
  $('track').checked=m.following;
  $('back').hidden=!m.back;
  $('back').textContent=m.back?'← 返回 '+m.back:'';
  $('back').title=$('back').textContent;
}

// Never restore a model answer or the "include my answer" consent across
// snapshots. Unsent text survives invalidation within its original scope.
const scopeKey=()=>JSON.stringify([projectKey,...(data?
  ['source',data.file,data.name,data.selection?data.start:null]:
  ['catalog',catalog?.feature?.id])]);
function remember(m){
  const keep=new Set(m.trail);
  keep.add(m.id);
  for(const key of memories.keys())if(!keep.has(key))memories.delete(key);
  if(!data&&!catalog)return;
  const key=scopeKey(),follow=$('follow').value,draft=data?$('draft').value:'';
  const writing={follow,draft,mode,index,question:$('question').textContent};
  drafts.delete(key);
  if(draft||follow)drafts.set(key,writing);
  if(drafts.size>12)drafts.delete(drafts.keys().next().value);
  if(data&&keep.has(id)){
    memories.set(id,{...writing,model,expanded,scroll:$('content').scrollTop,hint:!$('hint').hidden,
      asked:$('asked').textContent,answer:$('answer').textContent,earlier:[...$('earlier').querySelectorAll('p')].map(p=>p.textContent)});
  }
}
function question(){
  const {q,line}=data.quizzes[index];
  $('counter').textContent='第 '+(index+1)+' 题，共 '+data.quizzes.length+' 题';
  $('question').textContent=q[0];
  $('locate').textContent='看第 '+line+' 行';
  $('locate').onclick=()=>jump({file:data.file,line});
  $('hint').textContent=q[1];$('hint').hidden=true;
  $('reveal').textContent='看提示';
  $('draft').value='';
  $('include').checked=false;
  $('next').textContent=index===data.quizzes.length-1?'再练一次':'下一题';
}
function update(){
  $('study').open=mode!=='explain';
  $('explain').hidden=mode!=='explain';
  for(const b of studyButtons){
    const current=b.dataset.mode===mode;
    b.setAttribute('aria-pressed',current);b.disabled=busy;
    $(b.dataset.mode).hidden=!current;
  }
  const ready=!!data?.snippet;
  $('ask').hidden=busy||!trusted||!ready;
  $('stop').hidden=!busy;
  $('ask').textContent=model?'发送给 '+model:'选择模型…';
  $('ask').title=$('ask').textContent;
  $('follow').disabled=busy;
  $('copy').disabled=busy||!ready;
  $('next').disabled=$('include').disabled=$('draft').disabled=busy;
  $('preview').hidden=!ready;
  $('previewTitle').textContent=(!trusted?'复制预览':'分享预览')+' · '+data.file;
  $('previewTitle').title=data.file;
  $('scope').textContent=!trusted?'受限工作区只支持本机阅读和复制。':
    (model?'继续发送会附上最近四轮问答。':'选择 VS Code 模型后才发送文件名、以下源码和问题。');
  if(!ready)$('progress').textContent='没有适合分享的代码行，请换一个位置。';
  protect();
}
function show(m){
  remember(m);
  const previous=catalog,oldKey=projectKey;
  ({serial,data,catalog,projectKey,trusted,id}=m);
  busy=false;held=undefined;mode='explain';
  controls(m);
  $('home').hidden=!m.canBrowse;
  for(const name of ['home','refresh','back'])$(name).disabled=!!(catalog?.busy||catalog?.flow);
  for(const name of ['save','askLocal'])$(name).disabled=!!catalog?.busy;
  $('home').setAttribute('aria-pressed',!!catalog);
  $('refresh').setAttribute('aria-pressed',!!data);
  $('tracking').hidden=!!catalog;
  $('paused').hidden=true;
  $('notice').textContent=m.loading?'正在读取当前项目…':m.notice||'';
  $('empty').hidden=!!data||!!catalog||m.loading;
  $('lesson').hidden=!data;
  $('catalog').hidden=!catalog;
  $('tutor').hidden=!data&&!catalog;
  $('scopeBar').hidden=!catalog?.position;
  $('localTools').hidden=$('askLocal').hidden=!catalog;
  $('copy').hidden=!data;
  $('stop').hidden=$('ask').hidden=$('preview').hidden=true;
  $('progress').textContent=$('source').textContent='';
  $('follow').disabled=false;
  const writing=drafts.get(scopeKey());
  $('follow').value=writing?.follow||'';
  if(catalog)return showCatalog(previous,oldKey===projectKey);
  if(!data){
    $('draft').value=$('answer').textContent='';
    return;
  }
  const saved=memories.get(id);
  model=saved?.model||'';
  $('follow').placeholder='这段代码如何决定结果？';
  $('range').textContent=data.selection?'所选行':'第 '+data.focus+' 行';
  mode=saved?.mode||(writing?.draft&&data.mode==='explain'?writing.mode:data.mode);
  index=saved?.index??Math.max(0,data.quizzes.findIndex(item=>item.q[0]===writing?.question));
  $('title').textContent=data.name;
  $('file').textContent=data.file+':'+data.start+(data.end!==data.start?'–'+data.end:'');
  $('file').onclick=()=>jump({file:data.file,line:data.focus,column:data.column});
  $('functions').open=false;
  $('functions').hidden=!data.functions.some(otherFunction);
  $('fnSearch').value='';
  $('fnList').replaceChildren();
  $('outline').textContent=data.outline;
  const steps=$('steps');steps.replaceChildren();
  const groups=Map.groupBy(data.steps,p=>p.line);
  for(const group of groups.values()){
    const p=group[0];
    const row=el('li',''),spot=el('button','');
    if(p.line===data.focus){
      row.className='current';spot.setAttribute('aria-current','location');
    }
    spot.append(el('span','第 '+p.line+' 行'),el('b',p.label),el('code',p.code));
    if(p.example)spot.append(el('small',p.example));
    else for(const part of group)if(part.detail)spot.append(el('small',part.detail));
    spot.onclick=()=>jump(p);row.append(spot);
    for(const part of group)if(part.target){
      const target=el('button','查看 '+part.target.file+':'+part.target.focus+' →');
      target.className='link';target.onclick=()=>jump(part.target,true,part.line);row.append(target);
    }
    steps.append(row);
  }
  const rows=[...steps.children];
  const focus=rows.findIndex(row=>row.classList.contains('current'));
  const start=Math.max(0,Math.min(rows.length-4,focus-1));
  const more=$('more'),extra=rows.filter((row,i)=>i<start||i>=start+4);
  more.hidden=!extra.length;
  function expand(all){
    expanded=all;
    for(const node of extra)node.hidden=!all;
    more.textContent=all?'收起步骤':'展开全部 '+rows.length+' 个步骤';
    more.onclick=()=>expand(!all);
  }
  expand(!!saved?.expanded);
  if(!data.steps.length)steps.append(el('li','没识别出常见输入或分支。可以在编辑器中选择更大的范围。'));
  const refs=$('callers');
  refs.hidden=!data.callers.length;refs.open=false;
  refs.replaceChildren(el('summary','谁可能用到它 · '+data.callers.length+' 处'));
  for(const ref of data.callers){
    const b=el('button',ref.label+' · '+ref.file+':'+ref.line);b.className='link';
    b.onclick=()=>jump(ref,true);refs.append(b,el('br',''));
  }
  const key=data.steps.find(s=>s.label.includes('条件')||s.label.includes('循环'))||data.steps[0];
  $('minute').replaceChildren(el('li','前 15 秒：用一句话解释 '+data.name+' 解决什么问题。'),
    el('li','接着 30 秒：拿一个输入，'+(key?'讲清第 '+key.line+' 行对结果的影响。':'说出哪些变量发生变化。')),
    el('li','最后 15 秒：'+data.quizzes[0].q[0]));
  $('source').textContent=data.file+'\n'+data.snippet;$('preview').open=false;
  $('answer').textContent=saved?.answer||'';$('asked').textContent=saved?.asked||'';
  $('thread').hidden=!saved?.answer;
  $('follow').value=saved?.follow??writing?.follow??'';
  $('earlier').replaceChildren(el('summary','之前的问答'));
  for(const text of saved?.earlier||[])$('earlier').append(el('p',text));
  $('earlier').hidden=!saved?.earlier?.length;$('earlier').open=false;
  question();
  $('draft').value=saved?.draft??writing?.draft??'';
  if(!saved&&writing?.draft)$('progress').textContent='已恢复草稿，请对照当前源码和题目核对。';
  if(saved?.hint)$('reveal').click();
  update();$('content').scrollTop=saved?.scroll||0;
}
function otherFunction(fn){
  return data.selection||data.name!==fn.name||data.file!==fn.file||data.line!==fn.line;
}
function entry(label,detail,action){
  const button=el('button',label);
  button.className='entry';button.onclick=action;
  if(detail){
    const small=el('small',detail);small.title=detail;button.append(small);
  }
  return button;
}
// Build only the visible page of potentially thousands of symbols.
function pageOf(container,items,render,size=24){
  container.replaceChildren();
  let offset=0;
  function more(){
    const end=Math.min(offset+size,items.length);
    while(offset<end)container.append(render(items[offset++]));
    if(offset===items.length)return;
    const next=el('button','显示更多 · 余 '+(items.length-offset)+' 项');
    next.className='link';next.onclick=()=>{next.remove();more()};
    container.append(next);
  }
  more();
}
function functions(){
  if(!data||!$('functions').open)return;
  const term=$('fnSearch').value.trim().toLowerCase();
  const options=data.functions.filter(fn=>otherFunction(fn)&&(fn.name+' '+fn.file).toLowerCase().includes(term));
  pageOf($('fnList'),options,fn=>entry(fn.name,fn.file+':'+fn.line,()=>jump(fn,true)));
  if(!options.length)$('fnList').textContent='没有匹配的函数。';
}
$('functions').ontoggle=functions;
$('fnSearch').oninput=functions;
$('study').ontoggle=()=>{
  if(!data||$('study').open===(mode!=='explain'))return;
  if(!busy)mode=$('study').open?'practice':'explain';
  update();
};
for(const b of studyButtons)b.onclick=()=>{mode=b.dataset.mode;update()};
$('reveal').onclick=()=>{
  $('hint').hidden=!$('hint').hidden;
  $('reveal').textContent=$('hint').hidden?'看提示':'收起提示';
};
$('next').onclick=()=>{index=(index+1)%data.quizzes.length;question()};
$('refresh').onclick=()=>post('refresh');
$('back').onclick=()=>post('back');
$('track').onchange=()=>post('follow');
$('draft').oninput=$('follow').oninput=protect;
$('open').onclick=()=>post('open');

const size=12;
function site(item){
  const {file,column,label,featureId}=item,line=item.line??item.focus;
  const button=entry(label,file+':'+line,()=>post('locate',{file,line,column,featureId}));
  button.dataset.location=file+':'+line;
  if(catalog?.position?.file===file&&catalog.position.line===line)button.setAttribute('aria-current','location');
  if(item.code)button.append(el('code',item.code));
  button.title='定位到 '+file+':'+line;
  return button;
}
function report(container,answer,title){
  container.replaceChildren();
  if(!answer)return;
  const text=el('p',answer.text);text.className='report';
  container.append(el('h3',title),text);
  const items=el('div','');
  pageOf(items,answer.sites,site);
  container.append(items);
  if(answer.others?.length){
    const details=el('details',''),list=el('div','');
    details.append(el('summary',(['browser','flow'].includes(answer.kind)?'其他执行位置 · ':'其他测试 · ')+answer.others.length),list);
    details.ontoggle=()=>{if(details.open&&!list.childElementCount)pageOf(list,answer.others,site)};
    container.append(details);
  }
  if(answer.threads?.length){
    const details=el('details','');
    details.append(el('summary','查看执行过程'));
    details.ontoggle=()=>{if(details.open)details.scrollIntoView({block:'nearest'})};
    const list=el('ol','');
    for(const event of answer.threads)list.append(el('li',event));
    details.append(list);
    container.append(details);
  }
}
function filterActions(){
  const query=$('flowSearch').value.trim().toLowerCase();
  const list=$('flowActions');
  for(const button of list.children)button.hidden=!button.textContent.toLowerCase().includes(query);
  list.scrollTop=0;
  $('flowEmpty').hidden=!query||!!list.querySelector('button:not([hidden])');
}
function showFlow(previous){
  const {flow,flowPlan,result,busy,stopping,feature}=catalog;
  const live=!!flow,history=result?.kind==='flow';
  $('flowPanel').hidden=!(live||history||flowPlan&&!feature);
  $('flowOpen').hidden=live||!flowPlan||!!feature;
  $('flowStart').disabled=busy;
  $('flowLive').hidden=!live;
  $('flowPage').textContent=flow?.page||'';
  $('flowStop').disabled=!!stopping;
  $('flowStop').textContent=stopping?'正在结束…':busy?'停止观察':'结束观察';
  const list=$('flowActions');
  list.replaceChildren();
  if(live){
    const search=$('flowSearch');
    search.hidden=flow.actions.length<=8;
    search.disabled=busy;
    if(!previous?.flow||previous.busy||search.hidden)search.value='';
    for(const item of flow.actions){
      const button=el('button',(item.input?'填写 · ':'')+item.label);
      button.dataset.action=item.id;
      button.disabled=busy;
      button.onclick=()=>post('stepFlow',{actionId:item.id});
      list.append(button);
    }
    filterActions();
    $('flowStatus').textContent=busy?'正在观察…':!flow.actions.length?'当前页面未找到可操作的控件。':
      result?.text?.trim().split('\n').at(-1)||'选择下一步操作，结束后可保存记录。';
  }
  const target=live||history?$('flowReport'):$('check');
  if($('result').parentElement!==target)target.append($('result'));
}
function expandHistory(open){
  $('history').hidden=!open;
  $('historyToggle').setAttribute('aria-expanded',String(open));
}
const timestamp=record=>record.savedAt?new Date(record.savedAt).toLocaleString():'时间未知';
function renderRecords(){
  const {records,saved,recordKey}=catalog;
  const anchor=records.find(item=>item.key===recordKey)||saved;
  const filter=$('relatedOnly'),related=new Set(anchor.relatedKeys);
  $('historyFilter').hidden=!related.size;
  if(!related.size||filter.dataset.anchor!==anchor.key)filter.checked=false;
  filter.dataset.anchor=anchor.key;
  $('relatedLabel').textContent='只看'+(recordKey?'当前':'最新')+'记录及关联 · '+(related.size+1);
  $('relatedHint').hidden=!filter.checked;
  const query=$('historySearch').value.trim().toLowerCase();
  const visible=records.filter(item=>(!filter.checked||item.key===anchor.key||related.has(item.key))&&
    (!query||[item.title,item.question,item.status].join(' ').toLowerCase().includes(query)));
  if(!visible.length){
    $('historyList').replaceChildren(el('small','没有匹配的记录。'));
    return;
  }
  pageOf($('historyList'),visible,item=>{
    const row=el('div','');
    const title=item.question?item.title+' · '+item.question:item.title;
    const open=entry(title.length>72?title.slice(0,72)+'…':title,
      timestamp(item)+' · '+item.status+(item.hasResult?' · 含结果':''),()=>post('resume',{key:item.key}));
    open.title=title;
    if(item.key===recordKey)open.setAttribute('aria-current','true');
    const remove=el('button','删除…');
    remove.className='link';
    remove.setAttribute('aria-label','删除记录：'+title+' · '+timestamp(item));
    remove.onclick=()=>post('forget',{key:item.key});
    row.append(open,remove);
    return row;
  });
}
function showHistory(restored,sameProject){
  const {records,saved,flow,review,feature,plan,flowPlan}=catalog;
  $('saved').hidden=!saved||!!flow;
  if(!saved||restored||!sameProject){
    expandHistory(false);
    $('historySearch').value='';
  }
  if(saved){
    $('savedWhen').textContent='上次保存 · '+timestamp(saved);
    $('resume').textContent=saved.historical?'查看上次记录':'继续上次探索';
    $('resume').title=saved.title;
    $('historyToggle').textContent='探索记录 · '+records.length;
    renderRecords();
  }else $('historyList').replaceChildren();
  $('review').hidden=!review;
  $('previousText').textContent=review?.previousText||'';
  if(!review)return;
  if(restored)$('previousReport').open=false;
  $('reviewTitle').textContent=review.title;
  $('reviewStatus').textContent='旧版记录 · '+timestamp(review)+' · '+review.status;
  const changes=review.changedFiles||[];
  $('reviewChanges').textContent=changes.length?'变动：'+changes.slice(0,3).join('、')+
    (changes.length>3?' 等 '+changes.length+' 个文件':''):'';
  $('reviewChanges').title=changes.join('\n');
  $('previousReport').hidden=!review.previousText;
  const isFlow=review.kind==='flow'||catalog.result?.kind==='flow';
  const observe=isFlow&&flowPlan&&!feature;
  const verify=!isFlow&&plan.kind!=='none'&&(feature||!review.stale);
  const action=$('prepareCheck');
  action.hidden=!observe&&!verify&&!!feature;
  action.textContent=observe?'准备重新观察':verify?'准备复验':'重新查找功能';
  action.onclick=()=>{
    // Prepare only. Execution still requires the normal host confirmation.
    if(verify)$('check').open=true;
    const target=observe?'flowStart':!verify?'search':plan.experiments?.length?'trial':plan.kind==='native'?'first':'prediction';
    $(target).focus();
    $(target).scrollIntoView({block:'center'});
  };
  $('reviewNote').textContent=(review.stale?'旧行号已停用。':'引用文件未变，旧结果仍需复验。')+
    (observe?'请重新操作页面。':verify?'请核对本版范围，重新填写预测。':
      feature?'请用下方的当前源码重新核对。':'请在当前目录重新选择入口。');
}
function currentTrial(){
  return catalog.plan.experiments?.find(item=>item.id===$('trial').value);
}
function showTrial(){
  const {plan,busy}=catalog;
  const trial=currentTrial(),reload=trial?.kind==='reload',browser=plan.kind==='browser';
  $('trialInfo').hidden=!trial;
  $('trialInfo').textContent=trial?.description||'';
  $('plan').hidden=reload;
  $('predictionError').textContent='';
  $('predictionTitle').textContent=browser&&!reload?'你的预测（可选）':'你的预测';
  $('prediction').placeholder=reload?'两组刷新后会有什么不同？':browser?'点击后，页面会发生什么变化？':'例如：负数会触发错误分支';
  $('verify').textContent=reload?(busy?'正在对照两组刷新结果…':'检查并确认对照…'):
    browser?(busy?'正在自动点击并观察…':'自动点击并观察…'):(busy?'正在验证…':'检查并确认运行…');
  $('stopObservation').hidden=!busy||(!browser&&!reload);
}
$('trial').onchange=()=>{
  const selected=currentTrial();
  if(selected?.kind==='boundary'){
    [$('first').value,$('second').value]=selected.inputs;
    for(const radio of $('compare').querySelectorAll('input'))radio.checked=false;
  }
  showTrial();
};
function showCatalog(previous,sameProject){
  const {name,query,entries,total,offset,feature,structure,plan,answer,result,position,flow}=catalog;
  const same=sameProject&&previous&&previous.version===catalog.version&&previous.feature?.id===feature?.id;
  const locked=!!catalog.busy,browser=plan.kind==='browser';
  for(const name of ['reload','saved','review','find','features','pager','groups','scopeBar','relations','localAnswer','result'])$(name).inert=locked;
  $('projectName').textContent=name;
  $('reload').hidden=$('projectTools').hidden=!!flow;
  showFlow(previous);
  const restored=catalog.recordKey&&(!sameProject||previous?.recordKey!==catalog.recordKey);
  showHistory(restored,sameProject);
  $('save').textContent=catalog.review?'另存当前问题':'保存进度';
  $('save').title=catalog.review?'仅保存当前源码的位置与问题，不复制旧版结果':'新增一条本机记录，保留以前的探索';
  if(position){
    const address=position.file+':'+position.line;
    const label=catalog.positionLabel;
    $('position').textContent='当前 · '+(label?label+' · ':'')+address;
    $('position').title='定位到 '+address+(catalog.positionCode?'\n'+catalog.positionCode:'');
    $('position').onclick=()=>post('locate',position);
  }
  $('directory').hidden=!!feature||!!flow;
  $('feature').hidden=!feature;
  const native=entries.find(f=>f.id.startsWith('native:'));
  $('follow').placeholder=result?.kind==='flow'&&!catalog.review?'试试「第 3 步」或「刷新后数据库怎么读写？」':
    result?.experiment?.kind==='reload'&&!catalog.review?'两组刷新后的结果有什么不同？':
    result&&!catalog.review?'这次实际运行的结果是什么？':
    position?'谁用到了这里？':feature?'谁用到了它？':native?'例如：'+native.name+'在哪里？':'描述现象，例如：为什么重开后进度变了？';
  if(catalog.question!==undefined)$('follow').value=catalog.question;
  if(!same||query!==previous?.query||offset!==previous?.offset)$('content').scrollTop=0;
  if(feature){
    $('featureName').textContent=feature.name;
    $('entry').textContent=feature.entry;
    if(same){
      const address=position&&position.file+':'+position.line;
      for(const button of $('groups').querySelectorAll('[data-location]')){
        if(button.dataset.location===address)button.setAttribute('aria-current','location');
        else button.removeAttribute('aria-current');
      }
    }else{
      const groups=$('groups');
      groups.replaceChildren();
      for(const group of feature.groups){
        const details=el('details','');
        details.append(el('summary',group.name+' · '+group.items.length));
        const list=el('div','');
        details.append(list);
        details.ontoggle=()=>{
          if(details.open&&!list.childElementCount)pageOf(list,group.items,site);
        };
        if(!groups.childElementCount||group.open)details.open=true;
        groups.append(details);
      }
    }
  }else{
    $('search').value=query;
    $('count').textContent=total?'找到 '+total+' 项'+(entries.some(f=>f.observable)?' · 选中按钮后，可确认自动点击并观察。':''):'没有匹配项。可以换个词，或在下方直接提问。';
    const list=$('features');list.replaceChildren();
    for(const feature of entries){
      const li=el('li','');
      const button=entry(feature.name,feature.entry,()=>post('catalog',{id:feature.id}));
      if(feature.observable||feature.id.startsWith('native:')){
        const kind=el('small',feature.observable?'可观察':feature.name==='main'?'程序入口':'函数');
        kind.className='kind';button.prepend(kind);
      }
      li.append(button);
      list.append(li);
    }
    $('pager').hidden=total<=size;
    $('page').textContent=(1+Math.floor(offset/size))+' / '+Math.ceil(total/size);
    $('prev').disabled=offset===0;
    $('nextPage').disabled=offset+size>=total;
  }
  $('relations').open=!!structure;
  const links=$('structure');
  links.replaceChildren();
  if(structure){
    if(structure.length){
      links.append(el('small','源码关联，不代表执行顺序。选择一项查看依据。'));
      const list=el('div','');links.append(list);
      pageOf(list,structure,item=>{
        const call=site({...item,label:item.from+' → '+item.to+' · '+item.kind});
        const target=item.target;
        if(!target||(target.file===item.file&&target.line===item.line&&target.column===item.column))return call;
        const pair=el('div','');
        pair.append(call,site({...target,label:'↳ '+item.to+' 的定义'}));
        return pair;
      });
    }else links.textContent='当前范围没有可定位的结构关系。';
  }
  // Keep observation next to the selected action, above the source groups.
  // Reuse the same form to preserve the prediction while navigating its code.
  const tools=browser?$('feature'):$('projectTools');
  if($('check').parentElement!==tools)tools.insertBefore($('check'),browser?$('groups'):null);
  const trials=plan.experiments||[];
  const heading=browser?'观察实际运行':'验证预测';
  $('checkTitle').textContent=heading+(trials.length?(plan.kind==='native'?' · 边界实验':' · 刷新对照'):'');
  $('plan').textContent=plan.description;
  $('experiment').hidden=plan.kind==='none';
  $('compare').hidden=plan.kind!=='native';
  $('predictionLabel').hidden=!browser&&plan.kind!=='node';
  if(!same||restored){
    $('experiment').reset();
    $('check').open=false;
  }
  if(!flow&&(result&&result.kind!=='flow'||locked))$('check').open=true;
  const select=$('trial');
  const chosen=same&&!restored?select.value:!catalog.review&&result?.experiment?.id;
  $('trialChoice').hidden=!trials.length;
  select.replaceChildren(new Option(browser?'点击一次，观察变化':plan.kind==='native'?'自选两组输入':'运行项目测试',''));
  for(const item of trials)select.add(new Option(item.label,item.id));
  const selection=trials.find(item=>item.id===chosen);
  if(selection){
    select.value=selection.id;
    if((!same||restored)&&selection.kind==='boundary')[$('first').value,$('second').value]=selection.inputs;
  }
  $('compare').disabled=$('prediction').disabled=$('verify').disabled=select.disabled=locked;
  showTrial();
  $('stopObservation').disabled=false;
  $('localAnswer').hidden=!answer;
  const measured=['observation','flow'].includes(answer?.kind);
  report($('localAnswer'),answer,(measured?'本次实测 · ':'')+(catalog.asked||'源码依据'));
  const history=result?.kind==='flow';
  report($('result'),locked&&!flow?null:result,catalog.review?'旧版结果 · 尚未复验':history?'连续观察记录':
    result?.experiment?.kind==='reload'?'刷新对照记录':browser?'实际运行记录':'验证结果');
  if(flow&&(!previous?.flow||previous.busy&&!locked))$('content').scrollTop=0;
  else if(restored&&catalog.review)$('review').scrollIntoView({block:'start'});
  else if(!flow&&!locked&&result&&(!same||previous?.busy||result.text!==previous?.result?.text))$('result').scrollIntoView();
  else if(answer&&(!same||answer.text!==previous?.answer?.text||catalog.asked!==previous?.asked))$('localAnswer').scrollIntoView();
  else if(structure&&!previous?.structure)$('relations').scrollIntoView();
}
$('flowStart').onclick=()=>post('startFlow');
$('flowStop').onclick=()=>post('stopFlow');
$('flowSearch').oninput=filterActions;
$('home').onclick=()=>post('catalog');
$('clearPosition').onclick=()=>post('clearPosition');
$('reload').onclick=()=>post('catalog',{refresh:true});
$('find').onsubmit=e=>{e.preventDefault();post('catalog',{query:$('search').value.trim()})};
$('prev').onclick=()=>post('catalog',{query:catalog.query,offset:Math.max(0,catalog.offset-size)});
$('nextPage').onclick=()=>post('catalog',{query:catalog.query,offset:catalog.offset+size});
$('relations').ontoggle=()=>{
  if($('relations').open&&catalog&&!catalog.structure){
    $('structure').textContent='正在查找关联…';
    post('structure');
  }
};
$('experiment').onsubmit=e=>{
  e.preventDefault();
  if(catalog.busy)return;
  const native=catalog.plan.kind==='native';
  const trial=currentTrial(),reload=trial?.kind==='reload';
  const prediction=native?$('compare').querySelector('input:checked')?.value:$('prediction').value.trim();
  if(!prediction&&(reload||catalog.plan.kind!=='browser')){
    $('predictionError').textContent=native?'请先选择两次结果是否一样。':'请先写下你的预测。';
    (native?$('compare').querySelector('input'):$('prediction')).focus();
    return;
  }
  $('predictionError').textContent='';
  post('verify',{prediction,inputs:native?[$('first').value,$('second').value]:[],experiment:reload?trial.id:undefined});
};
$('stopObservation').onclick=()=>{
  $('stopObservation').disabled=true;
  post('stopObservation');
};
$('save').onclick=()=>post('save',{question:$('follow').value.trim()});
$('resume').onclick=()=>post('resume',{key:catalog.saved.key});
$('historyToggle').onclick=()=>expandHistory($('history').hidden);
$('historySearch').oninput=renderRecords;
$('relatedOnly').onchange=renderRecords;
$('historyRefresh').onclick=()=>post('history');
$('forget').onclick=()=>post('forget',{all:true});
$('askLocal').onclick=()=>{
  const question=$('follow').value.trim();
  if(question)post('question',{question});
  else $('follow').focus();
};
$('follow').onkeydown=e=>{
  if(catalog&&(e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){
    e.preventDefault();$('askLocal').click();
  }
};
function input(){
  const draft=$('draft').value.trim(),follow=$('follow').value.trim();
  const review=mode==='practice'&&$('include').checked&&draft?'题目：'+$('question').textContent+'\n我的回答：'+draft+'\n请先点评我的回答，再问下一题。':'';
  return [review,follow].filter(Boolean).join('\n');
}
$('copy').onclick=()=>post('copy',{question:input()});
$('stop').onclick=()=>post('stop');
$('ask').onclick=()=>{
  pending=input()||suggest[mode];received=false;busy=true;update();
  $('progress').textContent=model?'正在核对源码…':'请选择模型，按 Esc 取消。';
  post('ask',{question:pending});
};
window.addEventListener('message',({data:m})=>{
  if(m.type==='show')return show(m);
  if(m.serial!==serial)return;
  if(m.type==='controls'){controls(m);protect();return}
  if(m.type==='copied')$('progress').textContent='已复制，可粘贴到 DeepSeek Harness 或 Codex。';
  if(m.type!=='reply')return;
  if(m.answer){
    if(!received){
      if($('answer').textContent){
        const old=$('earlier');
        old.append(el('p',$('asked').textContent),el('p',$('answer').textContent));
        if(old.children.length>9){old.children[1].remove();old.children[1].remove()}
        old.hidden=false;old.open=false;
      }
      $('thread').hidden=false;
      received=true;$('asked').textContent=pending;
      $('include').checked=false;
    }
    $('answer').textContent=m.answer;model=m.model;$('progress').textContent=model;
    $('follow').value='';
    if($('answer').getBoundingClientRect().top>$('content').getBoundingClientRect().bottom-70)$('thread').scrollIntoView();
  }
  if(m.error)$('progress').textContent=m.error;
  if(m.done){
    if(m.cancelled)$('progress').textContent=received?'已停止，回答可能不完整。':'已取消发送。';
    busy=false;update();
  }
});
post('ready');
