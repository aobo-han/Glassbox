import {api} from './shared.js';

const desc={
 read:['读取表单','页面把账号和口令收进同一个对象。这时还没发给服务器。'],
 check:['检查输入','浏览器先检查两栏是否填完整。它还不知道口令对不对。'],
 empty:['提示补填','页面拦下了这次提交，登录请求没有发出。'],
 send:['发送请求','浏览器把两项输入交给登录接口，等服务器给出结果。'],
 accept:['接收请求','服务器收到这次登录申请，拆出账号和口令。'],
 lookup:['查询账号','根据账号查找对应的成员记录。找到账号，只说明登记过。'],
 verify:['核对口令','查到账号后，服务器把输入的口令和该账号的验证信息作比对。'],
 session:['创建会话','验证通过，服务器签发临时凭证，后续访问可以识别这位用户。'],
 reject:['拒绝登录','服务器拒绝了这次登录，返回 401。没有为这次请求签发凭证。'],
 respond:['返回成功','服务器告诉页面验证通过，附上可显示的用户资料。'],
 receive:['读取响应','页面读取服务器的回复，再根据成功标记决定下一步。'],
 home:['打开手记','收到成功回复，页面显示手记和用户昵称。'],
 denied:['显示错误','页面显示服务器返回的提示，没有进入手记。']
};
const words={account:'账号',hasPasscode:'口令已填写',complete:'输入完整',found:'查到账号',matchCalls:'比对次数',matched:'口令匹配',created:'创建会话',status:'响应状态',ok:'是否成功'};
const codes={known:'示例账号',other:'其他账号',empty:'空'};
function steps(events){
  return events.map(({kind,file,line,value})=>{
    let [title,detail]=desc[kind];
    if(kind==='verify'){
      detail=!value.found?'没有找到这个账号，口令核对被跳过。':value.matched?'口令与账号匹配，可以创建会话。':'账号找到了，但口令不匹配。服务器因此拒绝登录，页面会留在原处。';
    }
    const values=Object.fromEntries(Object.entries(value).map(([k,v])=>[words[k]||k,codes[v]??v]));
    const place=kind==='lookup'?'数据库':file.startsWith('web/')?'浏览器':'服务器';
    return {title,detail,file,line,kind,values,place};
  })
}
export function convert({id,version,events,options},sample=false){
  const row=steps(events),last=events.at(-1).kind,verify=events.find(e=>e.kind==='verify');
  return {id,version,sample,title:last==='home'?'登录成功':last==='empty'?'输入不完整':verify?.value.found?'口令不匹配':'账号未找到',
    steps:row,options,focus:Math.max(0,row.findIndex(s=>['verify','check'].includes(s.kind)&&
      (last==='empty'?s.kind==='check':s.kind==='verify')))};
}
// Reuse the original snapshot format. Send just the recorded fields, never
// the project sources, user questions, annotated text or a form snapshot.
const reverse=lookup=>new Map(Object.entries(lookup).map(([k,v])=>[v,k]));
const fields=reverse(words),accounts=reverse(codes);
export function loginEvidence({id,projectId,version,steps}){
  const events=steps.map(({kind,file,line,values})=>{
    const value=Object.fromEntries(Object.entries(values).map(([label,v])=>{
      const key=fields.get(label);
      const raw=key==='account'?accounts.get(v):v;
      if(!key||!(raw===null||typeof raw==='boolean'||Number.isSafeInteger(raw)||
        key==='account'&&typeof raw==='string'))throw Error('登录记录有缺失，请重新操作。');
      return [key,raw];
    }));
    return {kind,file,line,value};
  });
  return {id,projectId,version,events};
}
export async function demo(){return api('/api/studio/login')}
export function mount(container,project,{onRun,onError,onResume,onReview}){
  const frame=document.createElement('iframe');
  frame.title='漫屿旅行手记登录页';frame.src='/embedded';
  let started;
  const ready=new Promise(resolve=>{started=resolve});
  // The embedded page owns the live form and can restore it without a new run.
  const reviewState=new MutationObserver(()=>onReview?.(!!frame.contentDocument?.querySelector('#resumeLive:not([hidden])')));
  async function message(event){
    if(event.origin!==location.origin||event.source!==frame.contentWindow)return;
    if(event.data?.type==='manyu-ready'){
      reviewState.disconnect();
      const resume=frame.contentDocument?.getElementById('resumeLive');
      if(resume)reviewState.observe(resume,{attributes:true,attributeFilter:['hidden']});
      onReview?.(!!resume&&!resume.hidden);
      return started();
    }
    if(event.data?.type==='resume')return onResume();
    if(event.data?.type!=='manyu')return;
    if(!event.data.id)return onError('本次操作没有完整记录，请重新登录。');
    try{onRun(convert(await api('/api/studio/run/'+event.data.id)))}catch(e){onError(e.message)}
  }
  window.addEventListener('message',message);
  container.replaceChildren(frame);
  if(project.sample)onRun(convert(project.sample,true));
  return {ready,reload(){frame.src='/embedded'},
    reviewing(){
      const doc=frame.contentDocument,resume=doc?.getElementById('resumeLive');
      if(!resume)return;
      const visible=!!doc.querySelector('.snapshot')?.inert;
      if(visible!==resume.hidden)return visible;
    },
    seek(run,i){
      const kind=run.steps[i].kind,fields=run.steps[0].values;
      const mode=['read','check'].includes(kind)?'login':kind==='home'?'journal':
        ['denied','empty'].includes(kind)?'error':'loading';
      const snapshot={mode,account:fields['账号']==='示例账号'?'linxia':fields['账号']==='空'?'':'其他账号',
        filled:fields['口令已填写'],name:'林夏',error:kind==='empty'?'请把账号和口令都填上。':'账号或口令不匹配，请再试一次。'};
      frame.contentWindow.postMessage({type:'review',snapshot},location.origin);
    },
    destroy(){reviewState.disconnect();window.removeEventListener('message',message);frame.remove()},
    async experiment(run,optionId,expected){
      const r=await api('/api/studio/contrast',{id:run.id,optionId,expected,saved:loginEvidence(run)});
      return {...r,steps:steps(r.events),events:undefined}
    }};
}
