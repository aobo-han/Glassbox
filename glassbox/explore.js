// The side view is scoped to one recorded operation. Never resubmit a form or
// replay HTTP in the browser; experiments consume a server-side plan by ID.
const $=id=>document.getElementById(id);
const variables={
  account:{name:'演示账号',choices:{known:'已登记',other:'未登记',empty:'留空'}},
  passcode:{name:'演示口令',choices:{matching:'匹配',different:'不匹配',empty:'留空'}}
};
const readable=v=>v===true?'是':v===false?'否':v==null?'未知':String(v);
function item(tag,text,style=''){
  const node=document.createElement(tag);
  node.textContent=text;
  if(style)node.className=style;
  return node;
}

export function explorer({stop,select,title,canShow,showSource}){
  const byRun=new WeakMap();
  const toggle=$('exploreToggle'),drawer=$('explore'),ask=$('question');
  let run=null,index=0,entry=null,request=null;

  function setOpen(open){
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?'返回回放':'追问与实验';
    drawer.hidden=!open;
    $('surface').classList.toggle('inquiry',open);
  }
  function close(){
    if(drawer.hidden)return false;
    setOpen(false);
    toggle.focus({preventScroll:true});
    return true;
  }
  function setStep(next,n=0){
    if(!drawer.hidden)setOpen(false);
    if(run!==next){
      if(request)request.abort();
      request=null;
      run=next;
      entry=null;
    }
    index=n;
    toggle.disabled=!run?.steps[0]?.runId;
    toggle.title=toggle.disabled?'这次没有可用于追问的关联记录':'查看依据、提出问题或做隔离实验';
  }

  function showRef(ref){
    const wrap=item('div',''),hint=item('div',ref.type,'hint');
    const point=run.steps[ref.step-1];
    if(point){
      const jump=item('button','第 '+ref.step+' 步 · '+title(point.id)+' · '+point.file+':'+point.line);
      jump.dataset.refStep=ref.step;
      jump.onclick=()=>{close();select(ref.step-1)};
      hint.append(jump);
    }
    if((!point||point.file!==ref.file||point.line!==ref.line)&&canShow(ref.file)){
      const link=item('button',ref.file+':'+ref.line);
      link.onclick=()=>showSource(ref.file,ref.line);
      hint.append(link);
    }
    wrap.append(hint,item(ref.type==='源码分析'?'code':'p',ref.text));
    return wrap;
  }
  function renderOutcome(result){
    $('outcome').hidden=!result;
    if(!result)return;
    $('verdict').textContent='实验验证 · '+result.verdict;
    $('reason').textContent=result.reason;
    $('comparison').tBodies[0].replaceChildren(...result.rows.map(({name,before,after})=>{
      const row=document.createElement('tr');
      row.append(item('td',name),item('td',readable(before)),item('td',readable(after),before===after?'':'changed'));
      return row;
    }));
    $('routes').replaceChildren(...[result.baseline,result.variant].map((ids,i)=>
      item('p',(i?'改动':'基准')+'：'+ids.map(title).join(' → '))));
  }
  function render(){
    const {reply,at,question,result,error}=entry;
    $('askError').hidden=!error;
    $('askError').textContent=error||'';
    $('research').hidden=!reply;
    $('ask').textContent=reply?'继续追问':'提问';
    ask.placeholder=reply?'接着这次分析，想核对什么？':'这次登录，哪一步让你好奇？';
    if(!reply)return;
    $('asked').textContent='第 '+at+' 步 · '+(question||'手动对照');
    $('answer').textContent=reply.answer;
    const refs=reply.refs||[];
    $('evidenceHeading').hidden=!refs.length;
    $('refCount').textContent='依据与边界 · '+refs.length+' 条';
    $('seePrediction').hidden=!reply.plan;
    $('references').replaceChildren(...refs.map(showRef));
    $('how').hidden=!reply.tools?.length;
    $('how').querySelector('ol').replaceChildren(...(reply.tools||[]).map(t=>item('li',t)));
    const {plan}=reply;
    $('proposal').hidden=!plan;
    if(plan){
      $('change').textContent='隔离实验 · '+plan.metric;
      $('prediction').textContent='预测：'+plan.prediction;
      $('refute').textContent='能推翻它的结果：'+plan.refute;
    }
    renderOutcome(result);
  }
  function lock(busy){
    $('working').hidden=!busy;
    $('ask').hidden=busy;
    ask.readOnly=busy;
    $('runExperiment').disabled=busy;
    for(const el of $('manualForm').elements)el.disabled=busy;
  }
  toggle.onclick=()=>{
    if(close()||!run||toggle.disabled)return;
    stop();
    if(!byRun.has(run))byRun.set(run,{});
    entry=byRun.get(run);
    setOpen(true);
    $('scope').textContent='#'+run.number+' '+run.title+' · 第 '+(index+1)+' 步「'+title(run.steps[index].id)+'」';
    $('downloadRecord').href='/api/record/'+encodeURIComponent(run.steps[0].runId);
    $('downloadRecord').download='Glassbox-login-'+run.number+'.json';
    $('manualBox').open=false;$('how').open=false;
    $('manualForm').reset();populate();
    ask.value=entry.draft||'';
    lock(!!request);
    render();
    drawer.scrollTop=0;
  };
  ask.oninput=()=>{entry.draft=ask.value};

  async function post(path,values={}){
    if(!entry||request||!run)return;
    const controller=request=new AbortController();
    const start=Date.now(),focus=index+1;
    const update=()=>{
      const label=path==='ask'?'正在查找运行证据和源码':path==='manual'?'正在准备对照方案':'正在运行两份隔离副本';
      $('waiting').textContent=label+' · '+Math.floor((Date.now()-start)/1000)+' 秒';
    };
    entry.error='';$('askError').hidden=true;
    lock(true);update();
    const timer=setInterval(update,1000);
    try{
      const res=await fetch('/api/'+path,{
        method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({runId:run.steps[0].runId,...values})
      });
      const data=await res.json();
      if(controller!==request)return;
      if(!res.ok)throw Error(data.error||'处理失败，请重试。');
      if(path==='experiment'){
        entry.result=data;
      }else{
        entry.reply=data;entry.at=focus;
        entry.question=values.question;entry.result=null;
        if(path==='ask'){ask.value='';entry.draft=''}
      }
      $('manualBox').open=false;
      $('how').open=false;
      render();
      if(!drawer.hidden){
        const target=$(path==='experiment'?'outcome':path==='manual'?'proposal':'research');
        drawer.scrollTop+=target.getBoundingClientRect().top-drawer.getBoundingClientRect().top-10;
      }
    }catch(error){
      if(controller!==request)return;
      entry.error=controller.signal.aborted?'已停止，本次记录仍可查看。':
        error instanceof TypeError?'无法连接本地服务，请检查服务状态。':error.message;
      $('askError').textContent=entry.error;
      $('askError').hidden=false;
      drawer.scrollTop=0;
    }finally{
      clearInterval(timer);
      if(controller===request){request=null;lock(false)}
    }
  }
  $('abort').onclick=()=>request?.abort();
  $('seePrediction').onclick=()=>{
    $('proposal').scrollIntoView({block:'start'});
    $('runExperiment').focus({preventScroll:true});
  };
  ask.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('askForm').requestSubmit()}
  };
  $('askForm').onsubmit=e=>{
    e.preventDefault();
    if(!ask.value.trim())return;
    ask.blur();
    post('ask',{step:index+1,question:ask.value.trim(),previous:entry.reply?.planId||''});
  };
  function populate(){
    const field=variables[$('variable').value];
    $('to').replaceChildren(...Object.entries(field.choices).map(([value,text])=>new Option(text,value)));
    if($('variable').value==='passcode'&&run.steps.some(s=>s.id==='home'))$('to').value='different';
    if($('variable').value==='account'&&run.steps.some(s=>s.id==='verify'&&s.value.found))$('to').value='other';
  }
  $('variable').onchange=populate;
  $('manualForm').onsubmit=e=>{
    e.preventDefault();
    post('manual',{variable:$('variable').value,to:$('to').value,metric:$('metric').value,expected:$('expected').value==='true'});
  };
  $('runExperiment').onclick=()=>post('experiment',{planId:entry.reply.planId});
  return {setStep,close};
}
