// One synchronous action in the host document. Keep neither DOM references nor
// user-provided text in the resulting trace. A write is not evidence of a paint.
const areas={
  topic:'当前问题位置',inspect:'步骤详情',path:'执行路径',liveRail:'请求链路',
  trace:'数据流',lab:'对照实验',history:'探索记录',chat:'追问',projectArea:'作品区域',
  map:'关系图谱',atlas:'业务地图',live:'运行现场',modal:'对话框',toast:'提示',
  prev:'上一步',next:'下一步',play:'播放控制',count:'步骤总数',revision:'版本信息'
};
const allowed=new Set(['aria-pressed','aria-current','aria-expanded','hidden','disabled']);
const thisFile=import.meta.url;
const bound=48;
let running;

function areaOf(el){
  for(let node=el;node;node=node.parentElement){
    if(Object.hasOwn(areas,node.id))return areas[node.id];
    if(node.tagName==='NAV')return '工作台导航';
    if(node.tagName==='ASIDE')return '侧栏';
    if(node.tagName==='HEADER')return '顶部工具栏';
  }
  return '工作台';
}

function position(sources){
  const frames=[];
  for(const line of new Error().stack.split('\n').slice(1)){
    // Keep only a continuous synchronous chain. V8 may append async parents;
    // a native callback, eval or an unknown file is also a hard boundary.
    const m=/^\s*at (?!async |eval )(?:[^(]+ \()?(https?:\/\/[^\s()]+):(\d+):\d+\)?$/.exec(line);
    if(!m)break;
    if(!frames.length&&m[1]===thisFile)continue;
    const url=new URL(m[1]),file=url.pathname.slice(1),row=+m[2];
    if(m[1]===thisFile||url.origin!==location.origin||!/^studio\/(?:[\w-]+\/)*[\w-]+\.js$/.test(file)||
        !Object.hasOwn(sources,file)||!sources[file].split('\n')[row-1]?.trim())break;
    frames.push({file,line:row});
    if(frames.length===6)break;
  }
  const [writer,...via]=frames;
  return via.length?{...writer,via}:writer;
}

function describe(el,attr,before,after){
  const region=areaOf(el),values={区域:region,属性:attr};
  let title='更新'+region,detail;
  if(attr==='textContent'||attr==='innerHTML'){
    values.内容变化=before!==after;
    if(values.内容变化){
      detail=attr==='textContent'?'这里显示的文字发生变化。':'这块区域的页面内容发生变化。';
    }else{
      values.子节点变化=true;
      title=region+' · '+(attr==='textContent'?'文字':'网页内容')+'相同，子节点变了';
      detail='这次写入前后读到的值相同，但里面的节点不再是原来那一组。';
    }
  }else{
    const safe=v=>attr==='disabled'||attr==='hidden'?v!==null:
      v===null?'未设置':v==='true'?true:v==='false'?false:v==='page'?'当前页':'其他状态';
    values.之前=safe(before);values.之后=safe(after);
    detail='工作台更改了这块区域的状态。';
    if(attr==='aria-pressed'){
      let target=region;
      if(el.tagName==='BUTTON'&&el.parentElement?.id==='path'){
        let number=1;
        for(let b=el.previousElementSibling;b;b=b.previousElementSibling)if(b.tagName==='BUTTON')number++;
        values.步骤序号=number;
        target+='第 '+number+' 步';
      }
      title=after==='true'?'选中'+target:after==='false'?'取消选中'+target:'更新'+target+'选中状态';
    }
    if(attr==='aria-current'&&after==='page')title='标记'+region+'的当前页';
    if(attr==='hidden')title=(after===null?'展开':'隐藏')+region;
  }
  return {title,detail,values};
}

export function beginGesture(sources,active=()=>true){
  running?.();
  const steps=[],undo=[];
  const attr=Element.prototype.getAttribute;
  const children=Object.getOwnPropertyDescriptor(Node.prototype,'childNodes').get;
  let timer,done=false;
  function finish(){
    if(!done){
      done=true;clearTimeout(timer);
      for(const restore of undo.reverse())try{restore()}catch{ /* Another script locked this descriptor. */ }
      running=null;
    }
    return steps;
  }
  function wrap(proto,key,slot,read,attribute=key){
    const original=Object.getOwnPropertyDescriptor(proto,key);
    if(!original?.configurable||typeof original[slot]!=='function')return;
    const native=original[slot];
    function observe(...args){
      const name=slot==='set'?attribute:typeof args[0]==='string'?args[0].toLowerCase():null;
      let before,nodes,trace=false;
      try{
        trace=!done&&!steps.truncated&&active()&&(slot==='set'||allowed.has(name))&&this instanceof Element&&
          this.ownerDocument===document&&this.isConnected&&
          !this.closest('input,textarea,select,script,style,[contenteditable]');
        if(trace){
          before=read.call(this,name);
          // Keep only direct child identities, and only for this call.
          if(name==='innerHTML'||name==='textContent')nodes=Array.from(children.call(this));
        }
      }catch{trace=false}
      const result=Reflect.apply(native,this,args);
      if(trace&&!done)try{
        const after=read.call(this,name);
        const next=nodes&&before===after&&children.call(this);
        if(before!==after||next&&(nodes.length!==next.length||nodes.some((node,i)=>node!==next[i]))){
          const site=position(sources);
          if(site&&steps.length>=bound)steps.truncated=true;
          else if(site)steps.push({...site,kind:'dom',place:'浏览器',...describe(this,name,before,after)});
        }
      }catch{ /* Missing observation must never change the page's behaviour. */ }
      return result;
    }
    Object.defineProperty(proto,key,{...original,[slot]:observe});
    undo.push(()=>{
      if(Object.getOwnPropertyDescriptor(proto,key)?.[slot]===observe)Object.defineProperty(proto,key,original);
    });
  }
  try{
    for(const [proto,key] of [[Node.prototype,'textContent'],[Element.prototype,'innerHTML']]){
      const read=Object.getOwnPropertyDescriptor(proto,key)?.get;
      if(read)wrap(proto,key,'set',read);
    }
    wrap(HTMLElement.prototype,'hidden','set',attr);
    wrap(HTMLButtonElement.prototype,'disabled','set',attr);
    wrap(Element.prototype,'ariaPressed','set',attr,'aria-pressed');
    wrap(Element.prototype,'ariaCurrent','set',attr,'aria-current');
    for(const name of ['setAttribute','removeAttribute','toggleAttribute'])wrap(Element.prototype,name,'value',attr);
    running=finish;
    timer=setTimeout(finish,0);
    return finish;
  }catch(error){finish();throw error}
}
