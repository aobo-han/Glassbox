// This function is serialized into the opaque frame. No closure from the
// workbench and no real storage or network capability crosses that boundary.
export async function bootstrap({markup,scripts,inputs,sequence,resources,port,initial,actions,intervention,slot,again,equalText,numbers,watchReturn,restore,companion}){
  const publish=port.postMessage.bind(port);
  const shorten=(str,n=96)=>String(str??'').replace(/\s+/g,' ').trim().slice(0,n);
  const add=EventTarget.prototype.addEventListener;
  const remove=EventTarget.prototype.removeEventListener;
  const nativeTimer=window.setTimeout.bind(window);
  const cancelTimer=window.clearTimeout.bind(window);
  const nativeThen=Promise.prototype.then;
  const sleep=ms=>new Promise(resolve=>nativeTimer(resolve,ms));
  const fields=new Map(Object.entries(initial));
  const snapshot=()=>Object.fromEntries(fields);
  const tape=[],sources=new WeakMap(),lastValues=new WeakMap(),timers=new Map();
  const original=new WeakMap(),letters=new Map(),sites=new Map();
  const selections=[];
  let template,opening,incomplete;
  const urls=[];
  let current,failed=false,targets=[],flash,control,group=0,caller=0,action=0,begun=0;
  let pending=0,fired=0,scheduled=0,settling=false,loading=true,dispatching=false;
  const playing=Array.isArray(actions);
  // Element identity stays in the opaque frame. A pick returns only step
  // numbers; matching hints for replicas are not part of the event tape.
  const hitTest=document.elementFromPoint?.bind(document);
  // A form control named "parentElement" can shadow the native getter.
  const parentOf=Object.getOwnPropertyDescriptor(Node.prototype,'parentElement').get;
  let epoch=0,hits;
  // Blur, hover and other unrecorded events can still change the visible work.
  // Watch only between recorded actions, never during an action or replay.
  const drift=new MutationObserver(invalidate);
  function invalidate(){
    if(!hits)return;
    drift.disconnect();
    hits=null;targets=[];flash?.cancel();
    publish({type:'drift',epoch});
  }
  const maxActions=128,maxWait=2600,maxSteps=128;
  const fail=msg=>{
    if(!failed)publish({type:'error',message:shorten(msg,190)});
    for(const id of timers.keys())cancelTimer(id);
    failed=true;
  };
  port.onmessage=({data})=>{
    if(failed)return;
    if(data.type==='pick'){
      const {request,x,y}=data;
      const reply={type:'picked',request,epoch};
      const ratio=n=>Number.isFinite(n)&&n>=0&&n<1;
      if(playing||current||settling||loading||!hits||!hitTest||data.epoch!==epoch||
        !ratio(x)||!ratio(y)||!innerWidth||!innerHeight)
        return publish({...reply,error:true});
      const target=hitTest(x*innerWidth,y*innerHeight);
      for(let node=target;node;node=parentOf.call(node)){
        const indices=hits.get(node);
        if(indices)return publish({...reply,indices,ancestor:node!==target});
      }
      return publish({...reply,indices:[],ancestor:false});
    }
    if(data.type!=='focus'||data.epoch!==epoch)return;
    flash?.cancel();
    const el=targets[data.index];
    if(!(el instanceof Element)||!el.isConnected||!el.getClientRects().length)return;
    const ring={outline:'3px solid #b14d08',outlineOffset:'2px'};
    flash=el.animate(matchMedia('(prefers-reduced-motion: reduce)').matches?[ring,ring]:
      [ring,{...ring,offset:.7},{...ring,outlineColor:'transparent'}],{duration:1300});
  };
  function source(position=false){
    const m=new Error().stack?.match(/glassbox-source-(\d+)\.js:(\d+):(\d+)/);
    if(!m||!scripts[m[1]])return null;
    return {file:scripts[m[1]].file,line:Number(m[2]),...(position?{column:Number(m[3])}:{})};
  }
  function begin(title){
    drift.disconnect();
    letters.clear();sites.clear();incomplete=false;
    hits=null;
    if(!playing)publish({type:'begin',epoch:++epoch});
    flash?.cancel();targets=[];caller=0;control=false;fired=0;scheduled=0;begun=performance.now();
    current={title,steps:[],over:false,writes:[],requests:[],controls:[],reads:[],bounds:[],skipped:false};
  }
  function record(loc,kind,title,detail,values={},element,parent=caller){
    if(!current||!loc||failed)return 0;
    if(current.steps.length>=maxSteps){current.over=true;return 0}
    targets.push(element);
    const order=current.steps.length+1;
    current.steps.push({...loc,kind,title,detail,values,order,action,parent:parent||null,
      elapsedMs:Math.round(performance.now()-begun)});
    return order;
  }
  // A template node retains its identity even if a different branch sets
  // its text. For generated nodes require a unique setter AND the same
  // structural position. Never choose by matching the displayed string.
  function textAt(el){
    if(!(el instanceof HTMLElement)||!document.body.contains(el)||el.childElementCount||
      el.matches('input,textarea,select,option,style,script')||el.textContent.length>160||
      el.closest('[hidden]')||!el.checkVisibility?.({visibilityProperty:true,opacityProperty:true}))return null;
    return el.textContent;
  }
  function observeText(){
    const marks={};
    if(incomplete)return {marks,reading:null};
    for(const [el,{index,site,value}] of letters){
      if(index<0||targets[index]!==el||textAt(el)!==value)continue;
      const at=original.get(el);
      if(at!=null)marks[index]={slot:{at},text:value};
      else if(sites.get(site)===el){
        const path=pathOf(el);
        if(path)marks[index]={slot:{site,path,tag:el.localName,id:el.id},text:value};
      }
    }
    if(!slot)return {marks};
    const el=slot.at!=null?template[slot.at]:sites.get(slot.site);
    if(!el||slot.at==null&&(original.has(el)||el.localName!==slot.tag||el.id!==slot.id||find(slot.path)!==el))
      return {marks,reading:null};
    const write=letters.get(el);
    const text=textAt(el);
    return {marks,reading:text==null?null:{text,writer:write?.value===text?write.where:null,index:write?.index}};
  }
  function finish(){
    if(!current||failed)return;
    const run=current;current=null;
    if(tape.length>maxActions)run.over=true;
    if(run.over)run.writes=run.requests=run.controls=[];
    const page=document.body.innerText.replace(/\s+/g,' ').trim();
    return {...run,...observeText(),selections:selections.slice(-6),visible:page.slice(0,12000),cut:page.length>12000,tape:tape.slice(0,maxActions),
      storage:snapshot(),durationMs:Math.round(performance.now()-begun),viewport:[innerWidth,innerHeight]};
  }
  function commit(){
    const run=finish();
    if(run&&(run.steps.length||!run.tape.length)){
      if(!playing&&!run.over){
        hits=new WeakMap();
        run.steps.forEach((step,index)=>{
          const el=targets[index];
          if(step.kind!=='dom'||!(el instanceof Element)||!el.isConnected)return;
          if(!hits.has(el))hits.set(el,[]);
          hits.get(el).push(index);
        });
        drift.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
      }
      publish({type:'run',run:opening?{...opening,followup:run}:run,epoch});
    }
    else if(run&&playing)fail('没有复现可定位的操作效果。');
    else if(run&&control)publish({type:'notice',message:'本次操作没有采集到可定位的变化，仍显示上一条记录。'});
  }
  async function idle(){
    do{
      await sleep(pending||timers.size?4:0);
      if(failed)throw Error('副本已停止。');
      if(performance.now()-begun>maxWait)throw Error('操作在 2.6 秒内未稳定。请缩短异步等待并检查 Promise 是否完成。');
    }while(pending||timers.size);
  }
  async function settle(){
    if(playing||loading||settling)return;
    settling=true;
    try{await idle();commit()}catch(e){fail(e.message)}
    finally{settling=false}
  }
  function titleOf(node,submitter){
    // A form exposes its named controls through properties such as "title".
    // Read the literal attributes so the heading never stringifies a control.
    const attr=name=>Element.prototype.getAttribute.call(node,name);
    if(node instanceof HTMLFormElement){
      const button=submitter&&(submitter.getAttribute('aria-label')||submitter.innerText||submitter.value);
      return shorten(button||attr('aria-label')||attr('title')||attr('name')||attr('id')||'表单',36);
    }
    return shorten(attr('aria-label')||attr('title')||node.labels?.[0]?.innerText||
      attr('name')||attr('id')||node.innerText||node.tagName,36);
  }
  function track(value,loc,parent){
    if(!(value instanceof Promise))return;
    pending++;
    const stamp=action;
    nativeThen.call(value,()=>{
      pending--;
      const held=action;action=stamp;
      record(loc,'resume','异步任务完成','处理函数返回的 Promise 已完成。',{},null,parent);
      action=held;
    },e=>{pending--;fail('异步任务执行失败：'+(e?.message||e))});
  }
  window.setTimeout=function(fn,delay=0,...args){
    const ms=Number(delay);
    if(typeof fn!=='function'||!Number.isFinite(ms)||ms<0||ms>1000||++scheduled>40)
      throw Error('只支持函数定时器，每次最多 1 秒，每组最多 40 次。');
    const loc=source(),stamp=action;
    const parent=record(loc,'timer','安排延时任务','登记一个稍后执行的函数。',{'等待毫秒':ms});
    const id=nativeTimer(()=>{
      if(failed)return;
      timers.delete(id);fired++;action=stamp;
      caller=record(loc,'resume','执行延时任务','运行先前安排的函数。',{'等待毫秒':ms},null,parent);
      try{track(fn.apply(window,args),loc,caller)}catch(e){fail(e.message)}
    },ms);
    timers.set(id,{loc,parent});
    return id;
  };
  window.clearTimeout=function(id){
    const task=timers.get(id);
    if(task)record(source(),'cancel','取消延时任务','该任务未进入执行阶段。',{},null,task.parent);
    timers.delete(id);cancelTimer(id);
  };
  // Preserve scheduling: a callback remains a native promise continuation.
  // Restore its initiating action when the browser invokes the callback.
  Promise.prototype.then=function(ok,bad){
    const loc=source(),parent=caller,stamp=action;
    if(!loc)return nativeThen.call(this,ok,bad);
    const wrap=fn=>typeof fn!=='function'?fn:function(v){
      action=stamp;
      caller=record(loc,'resume','继续处理异步结果','Promise 的回调开始执行。',{},null,parent);
      return fn(v);
    };
    return nativeThen.call(this,wrap(ok),wrap(bad));
  };

  const special=(kind,id)=>intervention?.kind===kind&&intervention.group===group&&intervention.id===id;
  // Only numerical trials in isolated replicas observe these calls. Invoke
  // the original exactly once, including in a return-value experiment.
  if(numbers&&playing)for(const op of ['min','max']){
    Math[op]=new Proxy(Math[op],{apply(fn,self,args){
      const result=Reflect.apply(fn,self,args);
      if(current&&group===(actions.at(-1)?.group??0)&&current.bounds.length<32&&
          args.length===2&&args.every(Number.isSafeInteger)){
        const loc=source(true);
        if(loc){
          const ordinal=current.bounds.length,index=current.steps.length;
          current.bounds.push({...loc,op,args,result,index});
          if(ordinal===watchReturn&&slot?.at!=null&&current.skipped)
            current.atReturn=textAt(template[slot.at]);
          // Anchor to the same read, occurrence, source column, operands
          // and computed value. Keep the native result for later inspection.
          const target=restore&&ordinal===companion?.ordinal?companion:restore;
          if(target&&current.skipped&&ordinal===target.ordinal&&index===target.index&&
             loc.file===target.file&&loc.line===target.line&&loc.column===target.column&&
             op===target.op&&Object.is(result,target.result)&&args.every((x,i)=>Object.is(x,target.args[i]))){
            const actual={ordinal,index,value:target.value};
            if(target===restore)current.restored=actual;
            else current.companion=actual;
            return target.value;
          }
        }
      }
      return result;
    }});
  }
  function write(key,next){
    key=String(key);
    if(key.length>128||String(next).length>2048||(!fields.has(key)&&fields.size>=40))
      throw Error('仅支持短文本本地存储。');
    const prev=fields.get(key)??null;
    const values={'键名':key,'之前':prev===null?'未保存':shorten(prev),'之后':next===null?'已删除':shorten(next)};
    const loc=source();
    if(loc&&current){
      const id=current.writes.length;
      current.writes.push({key,...loc,id});
      if(special('write',id)&&intervention.file===loc.file&&intervention.line===loc.line&&intervention.key===key){
        current.skipped=true;
        record(loc,'skip','跳过本次写入','实验副本保留了「'+key+'」写入前的值。',{'键名':key,'保留':values.之前});
        return;
      }
      record(loc,'write',next===null?'移除本地记录':'保存到本地',
        next===null?'从这个副本移除「'+key+'」。':'把「'+key+'」写入副本的本地存储。',values);
    }
    if(next===null)fields.delete(key);else fields.set(key,next);
  }
  const memory={
    get length(){return fields.size},
    key(i){return [...fields.keys()][i]??null},
    getItem(key){
      key=String(key);
      const value=fields.get(key)??null;
      const site=source(true);
      const loc=site&&{file:site.file,line:site.line};
      if(site&&current&&value!==null&&Number.isSafeInteger(Number(value))&&String(Number(value))===value){
        const id=current.steps.length;
        if(current.reads.length<8)current.reads.push({...site,id,key,value});
        if(special('read',id)&&intervention.key===key&&intervention.value===value&&
           intervention.file===site.file&&intervention.line===site.line&&intervention.column===site.column){
          current.skipped=true;
          record(loc,'skip','只换这一次读到的数','存储本身未在这里改写。其他读取仍按原代码执行。',
            {键名:key,原值:value,返回:intervention.next});
          return intervention.next;
        }
      }
      record(loc,'read','读取本地数据',value===null?'还没有保存「'+key+'」。':'找到了上次保存的「'+key+'」。',
        {'键名':key,'读到':value===null?'无记录':shorten(value)});
      return value;
    },
    setItem(key,value){write(key,String(value))},
    removeItem(key){write(key,null)},
    clear(){for(const key of [...fields.keys()])write(key,null)}
  };
  Object.defineProperty(window,'localStorage',{value:new Proxy(memory,{
    get(obj,key){return typeof key!=='string'||key in obj?obj[key]:obj.getItem(key)??undefined},
    set(obj,key,value){obj.setItem(key,value);return true},
    deleteProperty(obj,key){obj.removeItem(key);return true}
  })});

  function alternative(data){
    const options=[['',data]];
    if(data&&typeof data==='object')options.push(...Object.entries(data).slice(0,40));
    const pair=options.find(([,v])=>Array.isArray(v)&&v.length);
    if(pair)return {name:(pair[0]?'「'+pair[0]+'」':'')+'列表删除第一项',apply(){pair[1].shift()}};
    const scalar=options.find(([,v])=>['number','boolean'].includes(typeof v));
    if(!scalar)return null;
    const [key,v]=scalar,next=typeof v==='boolean'?!v:v===0?1:0;
    return {name:'将'+(key?'「'+key+'」':'数值')+'改为 '+next,apply(){if(key)data[key]=next;return key?data:next}};
  }
  window.fetch=async function(raw,options={}){
    if(typeof raw!=='string'||!Object.hasOwn(resources,raw)||String(options.method||'GET').toUpperCase()!=='GET'||options.body!=null)
      throw Error('仅可读取预先解析的本地 JSON，不会发送网络请求。');
    const loc=source();
    const item=resources[raw];
    let value=JSON.parse(item.text);
    const choice=alternative(value),id=current.requests.length;
    const applied=choice&&special('response',id)&&item.file===intervention.resource;
    if(choice)current.requests.push({id,...loc,resource:item.file,change:choice.name});
    if(applied){
      current.skipped=true;
      record(loc,'skip','调整本地响应','只在此副本对 '+item.file+' '+choice.name+'。');
      value=choice.apply()??value;
    }
    const node=record(loc,'fetch','读取本地 JSON','在副本中提供本地文件内容，没有发出网络请求。',
      {'文件':item.file,'方法':'GET','内容':shorten(JSON.stringify(value))});
    const response=new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});
    for(const method of ['json','text']){
      const fn=response[method].bind(response);
      response[method]=function(){
        caller=record(source()||loc,'response','解析本地响应','使用 response.'+method+'() 读取文件内容。',{'文件':item.file},null,node);
        const promise=fn();
        pending++;nativeThen.call(promise,()=>{pending--},()=>{pending--});
        return promise;
      };
    }
    return response;
  };

  const callbacks=new WeakMap();
  const titles={click:'点击',input:'输入',change:'变更',submit:'提交',reset:'重置表单',keydown:'按下键盘',keyup:'松开键盘',
    DOMContentLoaded:'文档加载',load:'页面加载'};
  const observed=type=>Object.hasOwn(titles,type);
  EventTarget.prototype.addEventListener=function(type,fn,options){
    if(typeof fn!=='function'||!observed(type))return add.call(this,type,fn,options);
    const loc=source();
    if(!loc)return add.call(this,type,fn,options);
    if(current&&!tape.length&&!current.steps.some(s=>s.kind==='listen'&&s.file===loc.file&&s.line===loc.line)){
      record(loc,'listen','准备接收'+titles[type],'在这行代码注册了事件处理函数。',{'事件':type,'函数':fn.name||'匿名函数'},this);
    }
    let list=callbacks.get(this);
    if(!list)callbacks.set(this,list=new WeakMap());
    let map=list.get(fn);
    if(!map)list.set(fn,map=new Map());
    if(!map.has(type))map.set(type,function(...args){
      const event=args[0];
      const values={'事件':type,'函数':fn.name||'匿名函数'};
      if(event instanceof KeyboardEvent)values['按键']=event.key;
      caller=record(loc,'handler','响应'+titles[type],'这条监听语句注册的处理函数开始运行。',values,this);
      const result=fn.apply(this,args);
      track(result,loc,caller);
      return result;
    });
    return add.call(this,type,map.get(type),options);
  };
  EventTarget.prototype.removeEventListener=function(type,fn,options){
    return remove.call(this,type,callbacks.get(this)?.get(fn)?.get(type)||fn,options);
  };
  const labels={textContent:'更新文字',innerText:'更新文字',innerHTML:'替换内容',hidden:'切换显示',className:'调整样式',
    'aria-label':'变更按钮名称','aria-pressed':'切换选中状态',value:'更新输入值'};
  function effect(loc,name,prev,next,element,key){
    if(!loc||prev===next)return;
    // Form control properties can change without a DOM mutation.
    if(hits&&element?.isConnected&&(key==='value'||key==='checked'))invalidate();
    record(loc,'dom',Object.hasOwn(labels,key)?labels[key]:'更新页面',name+' 发生变化。',{'之前':shorten(prev)||'空','之后':shorten(next)||'空'},element);
  }
  function label(el){return el.id?'#'+el.id:el.localName||'节点'}
  // CSS named properties are per-instance browser bindings. Return one proxy
  // per declaration and preserve its native receiver for reads and methods.
  const style=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'style'),styles=new WeakMap();
  if(style?.get&&style.configurable)Object.defineProperty(HTMLElement.prototype,'style',{...style,get(){
    const native=style.get.call(this);
    if(!styles.has(native))styles.set(native,new Proxy(native,{
      get:(obj,key)=>{
        const fn=obj[key];
        if(typeof fn!=='function')return fn;
        if(key!=='setProperty'&&key!=='removeProperty')return fn.bind(obj);
        return (name,...args)=>{
          const prev=obj.getPropertyValue(name),result=fn.call(obj,name,...args);
          effect(source(),label(this)+' 的 '+name,prev,obj.getPropertyValue(name),this,'className');
          return result;
        };
      },
      set:(obj,key,value)=>{
        const prev=obj[key];obj[key]=value;
        effect(source(),label(this)+' 的 '+String(key),prev,obj[key],this,'className');
        return true;
      }
    }));
    return styles.get(native);
  }});
  function patch(proto,name){
    const d=Object.getOwnPropertyDescriptor(proto,name);
    if(!d?.set||!d.get||!d.configurable)return;
    Object.defineProperty(proto,name,{...d,set(value){
      const text=name==='textContent'||name==='innerText';
      const loc=source(text);
      if(!loc)return d.set.call(this,value);
      const {file,line}=loc;
      const before=d.get.call(this);
      d.set.call(this,value);
      const next=d.get.call(this);
      // A setter can run without changing its value. Keep that distinct
      // from both a visible change and an element that was never touched.
      const equal=equalText&&text&&before===next&&this instanceof HTMLElement&&
        this.isConnected&&typeof next==='string'&&next.trim()!=='';
      if(equal)record({file,line},'dom','写入相同文字',label(this)+' 的 '+name+' 执行了赋值，前后文字相同。',
        {之前:shorten(before),之后:shorten(next),文字改变:false},this);
      else effect({file,line},label(this)+' 的 '+name,before,next,this,name);
      // Assigning '' to a newly created empty span is still a setter call.
      // Keep it for matching, without inventing a visible change step.
      if(text&&current&&!current.over&&this instanceof HTMLElement){
        // Count all targets, including one later overwritten by another
        // statement. Forgetting it would make a repeated site look unique.
        const site=JSON.stringify([file,line,loc.column,name]);
        if(sites.size>=maxSteps||letters.size>=maxSteps){incomplete=true;return}
        if(!sites.has(site))sites.set(site,this);
        else if(sites.get(site)!==this)sites.set(site,null);
        letters.set(this,{index:before===next&&!equal?-1:current.steps.length-1,where:{file,line},
          site,value:this.textContent});
      }
    }});
  }
  for(const [proto,name] of [[Node.prototype,'textContent'],[HTMLElement.prototype,'innerText'],
    [HTMLElement.prototype,'hidden'],[HTMLInputElement.prototype,'value'],[HTMLInputElement.prototype,'checked'],
    [HTMLTextAreaElement.prototype,'value'],[HTMLSelectElement.prototype,'value'],[Element.prototype,'className'],
    [Element.prototype,'innerHTML']])patch(proto,name);
  for(const method of ['setAttribute','removeAttribute','toggleAttribute']){
    const original=Element.prototype[method];
    Element.prototype[method]=function(key,...args){
      const loc=source(),before=this.getAttribute(key);
      const result=original.call(this,key,...args);
      effect(loc,label(this)+' 的 '+key,before,this.getAttribute(key),this,key);
      return result;
    };
  }
  // Keep the native token list (including when a script caches it), and
  // distinguish classList from other DOMTokenLists such as relList.
  const classes=Object.getOwnPropertyDescriptor(Element.prototype,'classList'),owners=new WeakMap();
  if(classes?.get&&classes.configurable)Object.defineProperty(Element.prototype,'classList',{...classes,get(){
    const list=classes.get.call(this);
    owners.set(list,this);
    return list;
  }});
  for(const method of ['toggle','remove','add','replace']){
    const original=DOMTokenList.prototype[method];
    DOMTokenList.prototype[method]=function(...args){
      const loc=source(),before=this.value;
      const result=original.apply(this,args);
      effect(loc,'元素样式类',before,this.value,owners.get(this));
      return result;
    };
  }
  for(const [proto,method] of [[Node.prototype,'appendChild'],[Node.prototype,'removeChild'],
    [Element.prototype,'append'],[Element.prototype,'replaceChildren'],[Element.prototype,'remove']]){
    const original=proto[method];
    proto[method]=function(...args){
      const loc=source(),out=original.apply(this,args);
      if(loc)record(loc,'dom','调整页面元素','执行 '+method+'，页面节点关系已更新。',{'目标':label(this)},this);
      return out;
    };
  }

  function pathOf(node){
    const path=[];
    for(let el=node;el!==document.body;el=el.parentElement){
      if(!el?.parentElement||path.length>40)return null;
      path.unshift(Array.prototype.indexOf.call(el.parentElement.children,el));
    }
    return path;
  }
  const find=path=>path?.reduce((node,n)=>node?.children[n],document.body);
  const field=el=>el?.matches('textarea,select,input:not([type=button]):not([type=submit]):not([type=reset]):not([type=hidden])');
  const checked=el=>el.matches('input[type=radio],input[type=checkbox]');
  const read=el=>checked(el)?el.checked:el.value;
  const assign=(el,v)=>{if(checked(el))el.checked=v;else el.value=v};
  function nextValue(el,value){
    if(el.matches('input[type=radio]'))return;
    if(checked(el))return !value;
    if(el instanceof HTMLSelectElement)return [...el.options].find(x=>x.value!==value&&!x.disabled)?.value;
    if(['number','range'].includes(el.type)){
      const by=Number(el.step)||1;
      const n=Number(value)||0;
      return String(el.max&&n+by>Number(el.max)?n-by:n+by);
    }
    return value?'':'样例';
  }
  let changedField;
  function collect(node){
    if(!current)return;
    const candidates=field(node)?[node]:
      [...(node.form||node.closest('form')||document).querySelectorAll('input,textarea,select')];
    for(const el of candidates){
      const ref=sources.get(el);
      if(!field(el)||!ref||el.disabled||el.readOnly||el.type==='password'||el.type==='file')continue;
      const path=pathOf(el),value=read(el),next=nextValue(el,value);
      if(!path||next===undefined||next===value||String(value).length>160)continue;
      const id=current.controls.findIndex(v=>String(v.path)===String(path));
      if(id!==-1)continue;
      if(current.controls.length>=6)break;
      const control={...ref,id:current.controls.length,path,value,next,name:titleOf(el),action,
        template:original.get(el),type:el.type};
      current.controls.push(control);
      const change=special('field',control.id)?intervention:
        intervention?.kind==='field'&&group===intervention.group&&control.id===companion?.id?companion:null;
      if(change&&change.action===action&&String(change.path)===String(path)&&change.value===value&&
         change.next===next&&change.template===control.template&&change.type===control.type&&change.name===control.name){
        assign(el,change.next);
        if(read(el)!==change.next)return fail('无法验证输入：控件没有接受指定的值。');
        if(change===intervention){changedField=el;current.skipped=true}
        else current.companion=control.id;
        record(ref,'skip',companion?'改变输入':'只改变一处输入','在本次事件处理前替换该字段的值。',
          {'字段':control.name,'之前':value,'之后':read(el)},el);
      }
    }
  }
  // Only a real input/change pair on one original single-select can
  // become a proposed follow-up. Do not repeat a submit, click or save.
  function selection(el,value){
    if(!(el instanceof HTMLSelectElement)||el.multiple||el.matches(':disabled')||!original.has(el))return;
    const matches=[...el.options].filter(o=>o.value===value);
    if(matches.length!==1||matches[0].matches(':disabled'))return;
    const label=matches[0].label;
    if(!label||label.length>64)return;
    return {at:original.get(el),name:titleOf(el),label,value};
  }
  function prepareFollowup(){
    const el=template[again.at];
    const choice=selection(el,again.value);
    if(!choice||el.value===choice.value||choice.name!==again.name||choice.label!==again.label||
      el.closest('[hidden]')||!el.getClientRects().length||getComputedStyle(el).visibility!=='visible')return false;
    const path=pathOf(el);
    if(!path)return false;
    for(const type of ['input','change'])actions.push({type,path,value:choice.value,group:1,fired:0});
    return true;
  }
  function capture(event){
    if(failed||playing&&!dispatching)return;
    if(loading){
      event.preventDefault();event.stopImmediatePropagation();return;
    }
    const node=event.target;
    if(!(node instanceof Element)||!document.body.contains(node))return;
    const type=event.type,btn=node.closest('button,[role=button],label,input,select,textarea')||node;
    if(type==='reset'&&source())return;
    const path=pathOf(node);
    if(!path||node.type==='file'||node.type==='password'||node.isContentEditable){
      fail('这个控件超出了可记录范围。');return;
    }
    const title=titles[type]+'「'+titleOf(btn,event.submitter)+'」';
    if(!current){group++;begin(title)}
    if(['submit','input','click','reset'].includes(type))current.title=title;
    control=type==='click'&&btn.matches('button,[role=button],label');
    caller=0;
    const item={type,path,group,fired};
    if(event instanceof KeyboardEvent){
      const {key,code,ctrlKey,shiftKey,altKey,metaKey,repeat}=event;
      item.key={key,code,ctrlKey,shiftKey,altKey,metaKey,repeat};
    }
    if(type==='input'&&event instanceof InputEvent)item.input={data:event.data,inputType:event.inputType};
    if(type==='submit'&&event.submitter)item.submitter=pathOf(event.submitter);
    if(field(node)&&(type==='input'||type==='change'||checked(node))){
      item.value=read(node);
      if(String(item.value).length>512){fail('演示输入最多 512 个字符。');return}
    }
    if(tape.length<=maxActions)tape.push(item);
    action=tape.length;
    if(type==='change'&&node instanceof HTMLSelectElement){
      const prev=tape.at(-2);
      const choice=selection(node,item.value);
      if(choice&&prev?.type==='input'&&prev.group===group&&prev.value===item.value&&String(prev.path)===String(path))
        selections.push({...choice,index:action-1});
    }
    if(['input','change','click','submit','keydown'].includes(type))collect(btn);
    // A captured submit is not guaranteed after a field change. Check here,
    // before the page handles it, even if collect first ran on submit itself.
    if(type==='submit'&&changedField&&node instanceof HTMLFormElement&&
       !node.noValidate&&!event.submitter?.formNoValidate&&node.matches(':invalid')){
      event.preventDefault();event.stopImmediatePropagation();
      return fail('无法验证输入：改变后的表单未通过校验，不能沿用原来的提交。');
    }
    const repeatsInput=type==='change'&&lastValues.get(node)===read(node);
    if(sources.has(node)&&['input','change','submit','reset'].includes(type)&&!repeatsInput){
      const value=read(node);
      const values=field(node)?{'字段':titleOf(node),'之前':lastValues.get(node)??'','之后':value}:
        {'事件':type,'提交按钮':event.submitter?titleOf(event.submitter):'无'};
      caller=record(sources.get(node),'input',title,type==='submit'?'收到表单提交事件，副本不会向外提交。':
        type==='reset'?'收到表单重置事件。':'读取这次事件中的控件状态。',values,node);
      if(field(node))lastValues.set(node,value);
    }
    settle();
  }
  function dispatch(item,prev,index){
    const el=find(item.path);
    if(!el)throw Error('找不到原操作中的元素，无法可靠复现。');
    if(opening&&(el!==template[again.at]||!selection(el,again.value)||
        item.type==='change'&&el.value!==again.value))throw Error('重开后无法在同一控件完成选择。');
    if(Object.hasOwn(item,'value')&&!(opening&&item.type==='change')){
      // A single selection/toggle can produce several events. Reapplying
      // the recorded value on change would undo the intervention on input.
      if(changedField&&(el===changedField||String(item.path)===String(intervention.path))){
        const paired=prev?.type==='input'&&item.type==='change'||
          prev?.type==='click'&&item.type==='input'&&checked(el);
        if(!paired||el!==changedField||String(prev.path)!==String(item.path)||
           item.value!==intervention.value||read(el)!==intervention.next)
          throw Error('无法验证输入：同一字段又发生了变化，不能沿用原来的操作。');
      }else assign(el,item.value);
    }
    const options={bubbles:true,cancelable:true};
    let e;
    if(item.key)e=new KeyboardEvent(item.type,{...options,...item.key});
    else if(item.type==='submit')e=new SubmitEvent('submit',{...options,submitter:find(item.submitter)||null});
    else if(item.input)e=new InputEvent('input',{...options,...item.input});
    else e=new Event(item.type,options);
    // Replay sends the recorded submit separately. After changing a field,
    // verify that its trigger still reaches the window uncancelled, as
    // localForm requires. A cancelled click with no recorded submit is fine.
    let checkSubmit=false,allowed=false;
    if(intervention?.kind==='field'&&intervention.group===item.group){
      const button=item.type==='click'&&el.closest('button,input[type=submit]');
      const enter=item.type==='keydown'&&e.key==='Enter'&&el instanceof HTMLInputElement;
      const form=enter?el.form:button?.type==='submit'?button.form:null;
      if(form)checkSubmit=actions.slice(index+1).some(next=>next.group===item.group&&
        next.type==='submit'&&find(next.path)===form);
    }
    const reached=event=>{if(event===e)allowed=!event.defaultPrevented};
    if(checkSubmit)add.call(window,item.type,reached);
    // Dispatch click without browser default activation. Follow-up native
    // input/change/submit events are already distinct entries in the tape.
    dispatching=true;
    try{if(item.type==='reset')HTMLFormElement.prototype.reset.call(el);else el.dispatchEvent(e)}
    finally{
      dispatching=false;
      if(checkSubmit)remove.call(window,item.type,reached);
    }
    if(!current)throw Error('未触发原操作，不能验证。');
    if(checkSubmit&&current.skipped&&!allowed)
      throw Error('无法验证输入：页面拦下了触发表单提交的事件，不能沿用原来的提交。');
  }
  async function replay(){
    for(let i=0;i<actions.length;i++){
      const item=actions[i];
      if(i&&item.group!==actions[i-1].group){
        await idle();finish();
      }else if(i){
        for(let k=0;k<8;k++)await Promise.resolve();
        while(fired<item.fired&&timers.size&&performance.now()-begun<maxWait)await sleep(1);
      }
      dispatch(item,actions[i-1],i);
    }
    await idle();
  }

  add.call(window,'error',e=>fail('网页脚本执行失败：'+(e.message||'请检查源码')),true);
  add.call(window,'unhandledrejection',e=>fail('异步处理失败：'+(e.reason?.message||'Promise 未完成')));
  add.call(window,'securitypolicyviolation',()=>fail('已阻止网页发起超出支持范围的操作。'));
  add.call(document,'submit',e=>e.preventDefault(),true);
  for(const type of ['input','change','click','submit','reset','keydown','keyup'])add.call(window,type,capture,true);
  function localForm(e){
    if(playing||e.defaultPrevented||loading)return;
    const node=e.target;
    const enter=e.type==='keydown'&&e.key==='Enter'&&node.matches('input[type=text],input:not([type]),input[type=number],input[type=search]');
    if(e.type!=='click'&&!enter)return;
    const button=enter?null:node.closest('button,input[type=submit],input[type=reset]');
    const form=enter?node.form:button?.form;
    if(!form||button&&button.type!=='submit')return;
    e.preventDefault();
    const submitter=button||form.querySelector('button[type=submit],button:not([type]),input[type=submit]');
    if(enter&&submitter){submitter.click();return}
    if(form.noValidate||submitter?.formNoValidate||form.reportValidity()){
      form.dispatchEvent(new SubmitEvent('submit',{submitter,bubbles:true,cancelable:true}));
    }
  }

  try{
    document.body.innerHTML=markup;
    template=Array.from(document.body.querySelectorAll('*'));
    template.forEach((node,i)=>original.set(node,i));
    document.documentElement.lang='zh-CN';
    const nodes=[...document.querySelectorAll('form,input,textarea,select,button')];
    for(const [i,item] of inputs.entries())if(nodes[i])sources.set(nodes[i],item);
    begin('打开网页');
    const codeAt=i=>{
      const {code,offset,replacements}=scripts[i];
      let text=code;
      for(const {start,end,index} of replacements.slice().reverse()){
        text=text.slice(0,start)+JSON.stringify(urls[index])+text.slice(end);
      }
      return '\n'.repeat(offset)+text+'\n//# sourceURL=glassbox-source-'+i+'.js';
    };
    // Edges are in topological order. Only the module specifier is replaced;
    // the browser handles bindings, default exports, re-exports and caching.
    for(const [i,row] of scripts.entries())if(row.module){
      urls[i]=URL.createObjectURL(new Blob([codeAt(i)],{type:'text/javascript'}));
    }
    for(const i of sequence){
      if(scripts[i].module){
        await import(urls[i]);
      }else{
        const script=document.createElement('script');
        script.textContent=codeAt(i);document.head.appendChild(script);script.remove();
      }
      if(failed)return;
    }
    for(const url of urls)if(url)URL.revokeObjectURL(url);
    document.dispatchEvent(new Event('DOMContentLoaded',{bubbles:true}));
    window.dispatchEvent(new Event('load'));
    await idle();
    // Sandboxed HTML forms do not normally even dispatch "submit". Keep
    // allow-forms disabled; deliver only an in-frame, cancelable DOM event.
    add.call(window,'click',localForm);
    add.call(window,'keydown',localForm);
    for(const el of nodes)if(field(el))lastValues.set(el,read(el));
    if(!current?.steps.length&&!failed)record({file:scripts[0].file,line:scripts[0].offset+1},
      'boot','载入网页脚本','文件入口已加载，尚未采集到可定位的更新。');
    loading=false;
    if(again){
      if(!prepareFollowup())return commit();
      opening=finish();
      await replay();
      return commit();
    }
    if(!actions?.length)return commit();
    finish();
    await replay();
    commit();
  }catch(e){fail(e.message)}
}
