// Plan a local lending handoff using only controls present in the current view.
export function lending({scene,actions,choose,goal,mark,role}) {
  goal('lending','上架 → 申请 → 审批 → 归还');
  const all=actions.filter(a=>!['page','replica'].includes(a.mode));
  const good=a=>a?.requests?.some(q=>q.status>=200&&q.status<300&&!/^(GET|HEAD|OPTIONS)$/.test(q.method));
  const by=t=>all.find(a=>a.tag===t&&good(a));
  const section=by('loan-section'),book=by('loan-book'),request=by('loan-request');
  const approval=by('loan-approve'),returned=by('loan-return');
  const proof=[section,book,request,approval,returned].filter(Boolean);
  const done=!!(section&&book&&request&&approval&&returned);
  mark('lending',proof,done,done?'已观察到分类、图书、申请、审批和归还的成功响应':
    approval?'已批准，等待读者归还':request?'已申请，等待馆员审批':book?'已上架，等待读者申请':section?'已建分类，等待上架':'等待馆员创建分类与图书');
  if(done)return {stop:true};
  const find=(re,p=()=>true)=>scene.items.find(i=>!i.blocked&&re.test(i.label)&&p(i));
  const pick=(i,intent,tag,persona)=>i?choose(i,intent,'normal',{tag,persona,useDemo:true}):undefined;
  const logout=find(/^(log\s*out|sign\s*out|退出登录)$/i);
  const login=find(/^(log\s*in|sign\s*in|登录)$/i,i=>i.form||i.auth);
  const desired=approval?'读者':request?'馆员':book?'读者':'馆员';
  if(role!==desired){
    if(logout)return pick(logout,'退出当前会话，切换借阅角色','loan-logout',desired);
    const persona=desired==='馆员'?/^(librarian|staff|admin|馆员|管理员)$/i:/^(user|reader|读者|用户)$/i;
    const select=find(persona,i=>!i.form&&!i.auth&&!i.nav);
    // Role tabs can remain visible after selection. Only select again after a logout
    // or a different role tab has been selected.
    const lastSelect=all.findLast(a=>a.tag==='loan-persona'||a.tag==='loan-logout');
    if(select&&!(lastSelect?.tag==='loan-persona'&&lastSelect.persona===desired))
      return pick(select,'选择'+desired+'登录身份','loan-persona',desired);
    return pick(login,'以'+desired+'身份登录','loan-login',desired)||
      pick(find(/^(toggle navigation|menu|打开菜单)$/i),'展开导航，查找退出入口','loan-menu',desired);
  }
  const nav=(re,intent,tag)=>pick(find(re,i=>!i.form),'进入'+intent,tag,desired);
  const submit=(re,tag,intent)=>pick(find(re,i=>i.form),'提交'+intent,tag,desired);
  const open=(re,tag,intent)=>pick(find(re,i=>!i.form),'打开'+intent,tag,desired);
  const toggle=()=>open(/^(toggle navigation|menu|打开菜单)$/i,'loan-menu','导航菜单');
  if(!section){
    return submit(/^(add|create|添加|创建)\s*(section|category|分类)$/i,'loan-section','分类表单')||
      open(/^(add|create|添加|创建)\s*(section|category|分类)$/i,'loan-open-section','分类表单')||
      nav(/^(sections|categories|分类|分区)$/i,'分类列表','loan-sections-nav')||toggle();
  }
  if(!book){
    return submit(/^(add|create|添加|创建)\s*(book|图书)$/i,'loan-book','图书表单')||
      open(/^(add|create|添加|创建)\s*(book|图书)$/i,'loan-open-book','图书表单')||
      nav(/^(books|图书)$/i,'图书列表','loan-books-nav')||toggle();
  }
  if(!request){
    const item=find(/^(request|申请|借阅)$/i,i=>i.owned);
    return pick(item,'申请本轮上架的图书','loan-request',desired)||
      nav(/^(home|books|首页|图书)$/i,'读者图书列表','loan-reader-nav')||toggle();
  }
  if(!approval){
    const item=find(/^(approve|批准|同意)$/i,i=>i.owned);
    return pick(item,'审批本轮借阅申请','loan-approve',desired)||
      nav(/^(requests|book requests|申请|借阅申请)$/i,'申请审核列表','loan-requests-nav')||toggle();
  }
  const item=find(/^(return|归还)$/i,i=>i.owned);
  return pick(item,'归还本轮借阅的图书','loan-return',desired)||
    nav(/^(books|issued books|图书|已借图书)$/i,'已借图书列表','loan-issued-nav')||toggle();
}
