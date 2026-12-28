const vscode=acquireVsCodeApi();
const $=id=>document.getElementById(id);
const el=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node};
let serial,data,mode,index,trusted,busy,model,pending,received,id,held,expanded;
const memories=new Map();
const post=(type,extra={})=>vscode.postMessage({type,serial,mode,...extra});
const jump=(target,inspect=false,from)=>post('jump',{file:target.file,line:target.line??target.focus,inspect,from});
const suggest={explain:'请带我讲清这段代码。',practice:'请按当前代码模拟老师追问。',recap:'给我一分钟复习提纲。'};
function protect(){
  const value=!!(data&&(mode!=='explain'||busy||$('answer').textContent||$('follow').value||$('draft').value));
  $('paused').hidden=!value||!$('track').checked;
  if(value!==held){held=value;post('hold',{value})}
}
function controls(m){
  $('track').checked=m.following;
  $('back').hidden=!m.back;
  $('back').textContent=m.back?'← 返回 '+m.back:'';
  $('back').title=$('back').textContent;
}
function remember(m){
  const keep=new Set(m.trail);
  keep.add(m.id);
  for(const key of memories.keys())if(!keep.has(key))memories.delete(key);
  if(data&&keep.has(id)){
    memories.set(id,{mode,index,model,expanded,scroll:window.scrollY,
      draft:$('draft').value,follow:$('follow').value,hint:!$('hint').hidden,tutor:$('tutor').open,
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
  for(const b of document.querySelectorAll('nav button')){
    const current=b.dataset.mode===mode;
    b.setAttribute('aria-pressed',current);b.disabled=busy;
    $(b.dataset.mode).hidden=!current;
  }
  const ready=!!data?.snippet;
  $('ask').hidden=busy||!trusted||!ready;
  $('stop').hidden=!busy;
  $('ask').textContent=model?'发送给 '+model:mode==='practice'?'选模型陪练':mode==='recap'?'选模型复习':'选模型讲解';
  $('follow').hidden=!ready;$('follow').disabled=busy;
  $('copy').disabled=busy||!ready;
  $('next').disabled=$('include').disabled=$('draft').disabled=busy;
  $('preview').hidden=!ready;
  $('scope').textContent=!ready?'此范围没有适合分享的行，请换一个位置。':!trusted?'受限工作区只支持本机阅读和复制。':
    (model?'发送时附上本次练习最近四轮问答。':'选择 VS Code 模型后才发送。也可复制到 Codex 或 DeepSeek。');
  protect();
}
function show(message){
  remember(message);
  ({serial,data,trusted,id}=message);
  const saved=memories.get(id);
  busy=false;held=undefined;model=saved?.model||'';
  controls(message);
  $('notice').textContent=message.loading?'正在读取当前项目…':message.notice||'';
  $('empty').hidden=!!data||message.loading;
  $('lesson').hidden=!data;
  if(!data){
    $('paused').hidden=true;
    $('draft').value=$('follow').value=$('answer').textContent=$('source').textContent='';
    return;
  }
  $('range').textContent=data.selection?'所选行':'第 '+data.focus+' 行';
  mode=saved?.mode||data.mode;index=saved?.index||0;
  $('title').textContent=data.name;
  $('file').textContent=data.file+' : '+data.start+(data.end!==data.start?'–'+data.end:'');
  $('file').onclick=()=>jump({file:data.file,line:data.focus});
  const select=$('functions');
  select.replaceChildren(new Option('跳到其他函数…',''));
  data.functions.forEach((fn,i)=>{
    if(!data.selection&&data.name===fn.name&&data.file===fn.file&&data.line===fn.line)return;
    select.add(new Option(fn.name+' · '+fn.file+':'+fn.line,String(i)));
  });
  select.hidden=select.length<=1;
  select.onchange=()=>{if(select.value!=='')jump(data.functions[Number(select.value)],true)};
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
  $('progress').textContent=model;
  $('answer').textContent=saved?.answer||'';$('asked').textContent=saved?.asked||'';
  $('follow').value=saved?.follow||'';
  $('tutor').open=!!saved?.tutor||!data.steps.length;
  $('earlier').replaceChildren(el('summary','之前的问答'));
  for(const text of saved?.earlier||[])$('earlier').append(el('p',text));
  $('earlier').hidden=!saved?.earlier?.length;$('earlier').open=false;
  question();
  $('draft').value=saved?.draft||'';
  if(saved?.hint)$('reveal').click();
  update();window.scrollTo(0,saved?.scroll||0);
}
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>{mode=b.dataset.mode;update()};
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
      received=true;$('asked').textContent=pending;
      $('include').checked=false;
    }
    $('answer').textContent=m.answer;model=m.model;$('progress').textContent=model;
    $('follow').value='';
    if($('answer').getBoundingClientRect().top>innerHeight-90)$('progress').scrollIntoView();
  }
  if(m.error)$('progress').textContent=m.error;
  if(m.done){
    if(m.cancelled)$('progress').textContent=received?'已停止，回答可能不完整。':'已取消发送。';
    busy=false;update();
  }
});
post('ready');
