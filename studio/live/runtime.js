// Executed in the opaque-origin project iframe. The privileged end keeps the
// session capability and is the only code that talks to the loopback gateway.
export function boot({app,port,probe,origins,entry,first,seed,identities},driver){
  const post=(type,data)=>port.postMessage({type,data});
  function storage(){
    const map=new Map();
    return {get length(){return map.size},getItem:k=>map.get(String(k))??null,
      key:i=>[...map.keys()][i]??null,clear:()=>map.clear(),removeItem:k=>map.delete(String(k)),
      setItem:(k,v)=>{map.set(String(k),String(v))}};
  }
  for(const key of ['localStorage','sessionStorage'])Object.defineProperty(window,key,{value:storage()});
  // Browser HTTP clients check document.cookie for CSRF tokens before sending.
  // Cookies from the real service remain in the session gateway, never in JS.
  const jar=new Map();
  Object.defineProperty(document,'cookie',{get:()=>[...jar].map(([k,v])=>k+'='+v).join('; '),
    set:raw=>{const [pair]=String(raw).split(';'),at=pair.indexOf('=');if(at>0)jar.set(pair.slice(0,at).trim(),pair.slice(at+1))}});
  function inject(tag,text){
    const el=document.createElement(tag);el.textContent=text;document.head.append(el);
  }
  document.body.innerHTML=app.html;
  inject('style',app.css||'');inject('script',probe);
  const pending=new Map();
  let serial=0,rows=[],options=[],before='',title='加载页面',started=performance.now(),timer,busy=true,consent=false,alerts=[],lost=0;
  const clean=s=>String(s).replace(/\b\S+@\S+\b/g,'[邮箱]').replace(/[A-Za-z0-9_+\/=-]{28,}/g,'…')
    .replace(/\s+/g,' ').trim();
  const visible=()=>clean(document.body.innerText).slice(0,16000);
  const controls=driver(clean,seed,identities);
  let command=null,acting=false,manual='',interrupted=false;
  for(const name of ['pointerdown','keydown'])addEventListener(name,e=>{
    if(!e.isTrusted)return;
    interrupted=true;
    post('takeover');
  },true);
  const anchor=()=>rows.findLast(r=>r.kind==='network-call'||r.kind==='request')||rows.findLast(r=>!r.place)||{file:entry,line:first};
  function drain(){
    lost+=__gbTrace.dropped;
    for(const s of __gbTrace.read()){
      // Never export raw input strings, credentials, response objects or headers.
      s.values=Object.fromEntries(Object.entries(s.values).filter(([,v])=>typeof v==='number'||typeof v==='boolean'));
      if(rows.length<6000)rows.push(s);else lost++;
    }
    __gbTrace.reset();
  }
  function begin(label){
    if(!busy){
      busy=true;before=visible();started=performance.now();title=label;post('busy');
    }
    schedule();
  }
  function schedule(){
    clearTimeout(timer);
    if(!pending.size)timer=setTimeout(finish,app.settle);
  }
  function finish(){
    if(!busy||pending.size||acting)return;
    drain();busy=false;
    const after=visible();
    // Typing alone must not replace the selected record or interrupt a question.
    if(title==='输入内容'&&manual===title&&before===after&&!alerts.length&&!rows.some(r=>r.place)){
      rows=[];manual='';lost=0;post('idle');return;
    }
    let at=0;
    if(before!==after)while(before[at]===after[at])at++;
    const excerpt=s=>s.slice(Math.max(0,at-12),at+70)||'（空）';
    const flags=controls.flags();
    const {file,line}=anchor();
    rows.push({file,line,kind:'dom',place:'浏览器',title:before===after?'页面文字未变化':'页面文字已更新',
      detail:'直接读取页面可见文字，显示首次差异附近的片段。位置关联请求发起点或最近执行的前端代码。',values:{
        之前:excerpt(before),之后:excerpt(after),耗时毫秒:Math.round(performance.now()-started),
        ...(command?{标记A可见:flags.markers[0],标记B可见:flags.markers[1],等待审批:flags.awaiting,...controls.check()}:{}),
        ...(alerts.length?{页面提示:alerts.join(' · ').slice(0,140)}:{}),...(lost?{超限未记录:lost}:{})}});
    post('run',{title,rows,options,command,manual});
    command=null;manual='';
    rows=[];options=[];alerts=[];lost=0;before=after;
  }
  window.alert=message=>{const m=clean(message).slice(0,140);alerts.push(m);post('alert',m)};
  window.confirm=message=>{
    const yes=consent;consent=false;post('reset');
    alert((yes?'已同意：':'已取消（可先勾选「允许下次确认」）：')+message);return yes;
  };
  window.fetch=(input,init={})=>{
    const url=new URL(input instanceof Request?input.url:input,location.origin+'/');
    if(!origins.includes(url.origin)&&url.origin!==location.origin)return Promise.reject(TypeError('项目外的地址已阻止'));
    const method=(init.method||input.method||'GET').toUpperCase();
    begin('后台请求');drain();
    const {file,line}=anchor(),key=++serial;
    const step={file,line,kind:'request',place:'浏览器',title:method+' · 发出请求',
      detail:'框架通过 fetch 发起请求，转到本机独立的后端。',values:{}};
    if(method!=='GET')Object.assign(step.values,controls.witness(init.body));
    rows.push(step);
    return new Promise((resolve,reject)=>{
      pending.set(key,{resolve,reject,step,time:performance.now()});clearTimeout(timer);
      post('fetch',{key,request:{method,path:url.pathname+url.search,
        headers:Object.fromEntries(new Headers(init.headers??input.headers)),body:init.body??null}});
    });
  };
  // Support browser Axios and other async JSON XHR clients over the same
  // capability as fetch. No arbitrary network access in the embedded page.
  window.XMLHttpRequest=class extends EventTarget{
    headers=new Headers();upload=new EventTarget();onloadend=null;readyState=0;
    open(method,url,async=true){
      if(!async)throw Error('不支持同步 XHR。');
      this.method=method;this.url=url;this.readyState=1;
    }
    setRequestHeader(k,v){this.headers.set(k,v)}
    getAllResponseHeaders(){return Array.from(this.res.headers,([k,v])=>k+': '+v).join('\r\n')}
    getResponseHeader(k){return this.res?.headers.get(k)??null}
    fire(type){
      const e=new Event(type);this.dispatchEvent(e);this['on'+type]?.(e);
    }
    abort(){this.end('abort')}
    end(type){
      if(this.done)return;
      this.done=true;clearTimeout(this.timer);this.readyState=4;
      this.fire('readystatechange');this.fire(type);this.fire('loadend');
    }
    async send(body){
      if(this.timeout)this.timer=setTimeout(()=>this.end('timeout'),this.timeout);
      try{
        const res=this.res=await fetch(this.url,{method:this.method,headers:this.headers,body});
        if(this.done)return;
        this.status=res.status;this.statusText=res.statusText;this.responseURL=this.url;
        this.responseText=await res.text();
        this.response=this.responseType==='json'?JSON.parse(this.responseText||'null'):this.responseText;
        this.end('load');
      }catch{this.end('error')}
    }
  };
  port.onmessage=({data:{type,key,data}})=>{
    if(type==='pause'){interrupted=true;return}
    if(type==='scene'||type==='act'){
      if(busy){post('answer',{key,busy:true});return}
      if(type==='scene'){post('answer',{key,scene:controls.scene()});return}
      begin('自主探索');
      acting=true;interrupted=false;command={key,clicked:false};
      controls.act(data,()=>interrupted).then(clicked=>{if(command?.key===key)command.clicked=clicked})
        .catch(()=>post('fault','控件已变化，正在重新观察。')).finally(()=>{acting=false;schedule()});
      return;
    }
    if(type==='consent'){consent=data;return}
    const op=pending.get(key);if(!op)return;
    const {step,resolve,reject}=op;
    drain();
    if(type==='request'){
      step.title=data.method+' '+data.path;
      step.values={...step.values,请求序号:data.seq,方法:data.method,路径:data.path};
      if(rows.filter(r=>r.kind==='request'&&r.place).length===1)title=step.title;
      return;
    }
    if(type==='step'){rows.push(data);return}
    pending.delete(key);
    const ok=type==='response';
    let shape,role,resourceState;
    if(ok)try{
      const body=JSON.parse(data.body);
      const status=body?.order?.status??body?.data?.status??body?.status;
      if(typeof status==='string'&&/^(Pending|Processing|Shipped|Delivered|Completed|In.Progress)$/i.test(status))resourceState=status;
      const kind=body?.data?.user?.role??body?.user?.role??body?.role;
      if(typeof kind==='string'&&/^[a-z][a-z_]{1,24}$/i.test(kind))role=kind.replace(/^role_/i,'').toLowerCase();
      shape=Array.isArray(body)?'数组':Array.isArray(body?.data)?'对象 · data 是数组':body===null?'空值':typeof body==='object'?'对象':'标量';
    }catch{}
    if(step.values.提交字段吻合)Object.assign(step.values,controls.witness(data?.body,true));
    rows.push({file:step.file,line:step.line,kind:'response',place:'浏览器',
      title:ok?'收到 HTTP '+data.status:'请求中止',values:{...step.values,...data?.refs,状态:ok?data.status:'连接异常',...(role?{返回角色:role}:{}),...(resourceState?{业务状态:resourceState}:{}),...(shape?{响应结构:shape}:{}),耗时毫秒:Math.round(performance.now()-op.time)},
      detail:'对应发起请求的前端代码位置。状态码来自本机服务的真实响应。'});
    if(ok){
      options.push(...data.options);
      try{resolve(new Response([204,205,304].includes(data.status)?null:data.body,{status:data.status,headers:data.headers}))}
      catch(e){reject(e)}
    }else reject(Error('请求中止'));
    schedule();
  };
  for(const t of ['click','submit','change','keydown','input']){
    addEventListener(t,e=>{
      if(t==='keydown'&&e.key!=='Enter')return;
      if(t==='input'&&(!e.isTrusted||!e.target.matches?.('input:not([type=checkbox]):not([type=radio]),textarea,[contenteditable]')))return;
      if(t==='click'&&e.target.matches?.('input:not([type=submit]):not([type=button]),textarea'))return;
      if(t==='change'&&e.target.matches?.('input:not([type=checkbox]):not([type=radio]),textarea'))return;
      const label=t==='input'?'输入内容':t==='submit'?'提交表单':t==='change'?'切换选项':'页面交互';
      if(e.isTrusted&&t!=='submit'){
        // Finish a settled request before the next click, even inside the debounce window.
        if(busy&&!pending.size&&!acting&&(command||rows.some(s=>s.kind==='request')))finish();
        const button=t!=='input'&&e.target.closest?.('button,[role="button"],a,input[type=submit],input[type=button]');
        const name=button&&clean(button.getAttribute('aria-label')||button.title||button.innerText||'').slice(0,48);
        if(command||pending.size)manual=null;
        else if(manual!==null)manual=name||label;
      }
      begin(label);
    },true);
  }
  addEventListener('submit',e=>e.preventDefault());
  function fault(error){
    begin('页面异常');drain();
    const {file,line}=anchor();
    const kind=['TypeError','ReferenceError','RangeError','SyntaxError'].includes(error?.name)?error.name:'Error';
    const unavailable=/emailjs|public key is required|service id is required/i.test(String(error?.message||error));
    const signature=unavailable?'外部邮件依赖未就绪':/\.map is not a function/.test(error?.message)?kind+' · .map 不可调用':kind;
    rows.push({kind:'fault',place:'浏览器',file,line,title:signature,values:{异常类型:signature},
      detail:'浏览器报告未处理的脚本异常。位置指向关联调用，不代表具体抛错行。'});
    post('fault','项目脚本发生异常：'+signature);
  }
  addEventListener('error',e=>fault(e.error));
  addEventListener('unhandledrejection',e=>fault(e.reason));
  inject('script',app.js);
  schedule();
}
