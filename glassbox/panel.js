import {ico} from './icons.js';
import {explorer} from './explore.js';

const $=id=>document.getElementById(id);
const desc={
 read:['读取表单','登录页 → 表单数据','浏览器把你填写的两项收进同一个对象，还没有发给后端。'],
 check:['检查输入','表单 → 本地判断','这里只看有没有填完整，口令对不对要交给后端。'],
 empty:['提示补填','本地判断 → 登录页','这次登录停在浏览器里，没有发出网络请求。'],
 send:['发送请求','浏览器 → 后端','这行发出请求，传的是打包成 JSON 的两个字段，不是整个文件。'],
 accept:['后端接收','浏览器 → 后端','后端把收到的文本拆回两个字段。和前一步对照，看看传过来了什么。'],
 lookup:['查询账号','后端 ⇄ SQLite','用账号查一条记录。能找到这个人，还不代表口令正确。'],
 verify:['核对口令','账号记录 → 验证结果','对照处理后的口令。这里的真假决定能不能继续创建会话。'],
 session:['创建会话','后端 → 临时通行证','服务器记住用户编号，生成一张临时通行证，稍后交给浏览器。'],
 reject:['返回拒绝','后端 → 浏览器','后端返回 401 和失败消息，不会签发新的会话。'],
 respond:['返回成功','后端 → 浏览器','正文里是可显示的资料，通行证通过响应头交给浏览器。'],
 receive:['读取响应','后端 → 浏览器','前端解开响应正文。下一步看 ok 的值，决定显示手记还是提示错误。'],
 home:['打开手记','用户资料 → 手记页','验证通过。这里把返回的名字填到手记页，登录才在画面上完成。'],
 denied:['提示错误','错误消息 → 登录页','把后端返回的消息显示在口令下方，页面没有跳转。']
};
const links={send:'accept',accept:'send',respond:'receive',reject:'receive',receive:'respond'};
const labels={send:'看发送处',accept:'看接收处',respond:'看返回处',reject:'看返回处',receive:'看读取处'};
function showRoute(step){
 const id=step.id,db=id==='lookup';
 const remote=id==='send'||id==='accept'?'out':id==='respond'||id==='reject'||id==='receive'?'back':'';
 const focus=db?'db':step.file.startsWith('web/')?'browser':'server';
 $('http').className='transfer '+remote;
 $('sql').className='transfer '+(db?'round':'');
 for(const el of $('pathway').querySelectorAll('.station')){
   const point=el.dataset.point;
   el.classList.toggle('current',point===focus);
   el.classList.toggle('connected',point!==focus&&(db?point==='server':remote&&point!=='db'));
 }
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const fmt=v=>v===false?'false':v===true?'true':v===null?'null':typeof v==='string'?v||'空':JSON.stringify(v);
const wait=[1900,1000,3100],rates=['1×','2×','0.6×'];
function highlight(s){
 return s.split(/(\/\/.*|'.*?'|\b(?:import|from|export|async|function|if|else|return|const|let|await|true|false|new|\d+)\b)/g).map((t,i)=>{
   if(i%2===0)return esc(t);
   const style=t.startsWith('//')?'comment':t.startsWith("'")?'literal':'keyword';
   return '<span class="'+style+'">'+esc(t)+'</span>'
 }).join('');
}
function numbered(lines,line){
 return lines.map((s,k)=>{
  const n=k+1;
  return '<div class="row'+(line===n?' hit':'')+'"><span>'+n+'</span><code>'+highlight(s)+'</code></div>'
 }).join('');
}
function showFacts({id,value:v}){
 const target=$('facts');
 function row(name,value,kind=''){
  return '<div class="fact"><span>'+esc(name)+'</span><b class="'+kind+'">'+esc(fmt(value))+'</b></div>'
 }
 function body(obj){
  return row('ok',obj.ok,obj.ok?'good':'bad')+(obj.ok?row('user',obj.user):row('message',obj.message));
 }
 switch(id){
  case 'send':case 'accept':case 'read':
   target.innerHTML=(id==='read'?row('来源','登录表单'):row('请求','POST /api/login'))+row('account',v.account)+row('passcode',v.passcode);break;
  case 'check':target.innerHTML=row('complete',v.complete,v.complete?'good':'bad')+row('下一步',v.complete?'可以发送':'留在当前页');break;
  case 'lookup':target.innerHTML=row('表名','members')+row('查找条件',v.account)+row('查询结果',v.row||'没有记录');break;
  case 'verify':target.innerHTML=row('账号存在',v.found)+row('口令匹配',v.found?v.correct:'没有账号，跳过核对',v.correct?'good':'bad')+row('下一步',v.correct?'创建会话':'拒绝登录');break;
  case 'session':target.innerHTML=row('用户编号',v.memberId)+row('Cookie',v.cookie+'（已隐藏）')+row('有效时间','30 分钟');break;
  case 'respond':case 'receive':case 'reject':
   target.innerHTML=row('状态码','HTTP '+v.status,v.status===200?'good':'bad')+body(v.body);break;
  case 'home':target.innerHTML=row('用户编号',v.id)+row('显示名字',v.name)+row('页面','我的旅行手记');break;
  default:target.innerHTML=row('提示文字',v.message)+row('页面','登录页');
 }
}


// Display the full, uninstrumented source. Keep the scroll position independent
// from the time slider; wheel, touch and keyboard reading stop any replay.
function editor(sources, stop) {
 const code=$('code');
 let currentFile='',marked=null,frame=0,number=0;
 function center(){
   if(!marked||!code.clientHeight)return rangeInfo();
   const top=marked.offsetTop-(code.clientHeight-marked.offsetHeight)/2;
   code.scrollTop=Math.max(0,top);
   code.scrollLeft=0;
   rangeInfo();
 }
 function focusLine(){
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(center);
 }
 function display(file,line){
   const rows=sources[file].trimEnd().split('\n');
   if(file!==currentFile){
     currentFile=file;
     $('file').textContent=file;
     code.innerHTML=numbered(rows,0);
     code.scrollTop=0;code.scrollLeft=0;
   }
   marked?.classList.remove('hit');
   number=line;
   marked=code.children[line-1]||null;
   if(marked){
     marked.classList.add('hit');
     $('locate').textContent='第 '+line+' 行';
   }
   focusLine();
   $('locate').hidden=!marked;
   $('env').textContent=line?(file.startsWith('web/')?'前端':'后端'):'源码预览';
   $('follow').textContent='滚动查看全文';
 }
 const pause=()=>{stop();};
 for(const name of ['wheel','touchstart','pointerdown','keydown'])code.addEventListener(name,pause,{passive:true});
 function rangeInfo(){
   const list=code.children;
   if(!list.length||!code.clientHeight)return;
   function lineAt(y){
     let lo=0,hi=list.length-1;
     while(lo<hi){
       const mid=(lo+hi)>>1;
       const row=list[mid];
       if(row.offsetTop+row.offsetHeight<=y)lo=mid+1;
       else hi=mid;
     }
     return lo+1;
   }
   const first=lineAt(code.scrollTop),last=lineAt(code.scrollTop+code.clientHeight-1);
   $('size').textContent=first+'–'+last+' / '+list.length+' 行';
   const off=marked&&(number<first||number>last);
   $('locate').classList.toggle('outside',!!off);
   $('follow').textContent=off?'点行号回到执行处':code.scrollHeight>code.clientHeight?'滚动查看全文':'已显示全文';
 }
 code.onscroll=rangeInfo;
 new ResizeObserver(rangeInfo).observe(code);
 $('locate').onclick=()=>{stop();center();code.focus({preventScroll:true})};
 $('wrap').onclick=()=>{
   stop();
   const nowrap=document.body.classList.toggle('nowrap');
   $('wrap').setAttribute('aria-pressed',String(!nowrap));
   $('wrap').title=(nowrap?'开启':'关闭')+'自动换行';
   focusLine();
 };
 function showSource(file,line,observed=false){
   stop();
   if(!Object.hasOwn(sources,file))return;
   $('filename').textContent=(observed?'':'源码分析 · ')+file+(line?' : '+line:'');
   $('listing').innerHTML=numbered(sources[file].trimEnd().split('\n'),line);
   $('viewer').showModal();
   $('listing').scrollTop=0;
   $('listing').querySelector('.hit')?.scrollIntoView({block:'center'});
 }
 function openFile(){showSource(currentFile,number,true)}
 $('file').onclick=openFile;$('showFile').onclick=openFile;
 $('dataToggle').onclick=()=>{
   const hide=!$('detail').hidden;
   $('detail').hidden=hide;
   $('dataToggle').setAttribute('aria-expanded',String(!hide));
 };
 return {display,focusLine,showSource}
}

function makeResizable(){
 const dock=$('dock'),handle=$('resize');
 let drag=null,preferred;
 try{preferred=Number(localStorage.getItem('gb.login.panelWidth'))}catch{}
 function update(w){
   const max=Math.max(360,Math.min(850,innerWidth-390));
   const px=Math.round(Math.min(max,Math.max(360,w||Math.max(402,Math.min(520,innerWidth*.34)))));
   dock.style.setProperty('--width',px+'px');
   handle.setAttribute('aria-valuemin',360);
   handle.setAttribute('aria-valuemax',max);
   handle.setAttribute('aria-valuenow',px)
 }
 function save(){
   try{localStorage.setItem('gb.login.panelWidth',String(preferred||0))}catch{}
 }
 handle.onpointerdown=e=>{
   if(e.button!==0)return;
   drag={start:e.clientX,width:dock.clientWidth,pointer:e.pointerId};
   handle.setPointerCapture(e.pointerId);
   document.body.classList.add('resizing');
   e.preventDefault();
 };
 handle.onpointermove=e=>{
   if(drag?.pointer===e.pointerId)update(drag.width+drag.start-e.clientX);
 };
 handle.onlostpointercapture=()=>{
   if(!drag)return;
   document.body.classList.remove('resizing');
   if(drag.width!==dock.clientWidth){
     preferred=dock.clientWidth;save();
   }
   drag=null;
 };
 handle.ondblclick=()=>{preferred=0;update();save()};
 handle.onkeydown=e=>{
   if(e.key==='Home')return handle.ondblclick();
   if(!['ArrowRight','ArrowLeft'].includes(e.key))return;
   e.preventDefault();
   update(dock.clientWidth+(e.key==='ArrowLeft'?24:-24));
   preferred=dock.clientWidth;
   save()
 };
 update(preferred);
 window.addEventListener('resize',()=>update(preferred));
}
export function mount(sources,revisit){
 const runs=[],$t=$('cursor'),tools=document.querySelector('.tools');
 let active=null,live=null,index=0,rate=0,clock=0,count=0,small=false;
 const mobile=matchMedia('(max-width:779px)');
 small=mobile.matches;
 let expanded=false,review=false;
 const reader=editor(sources,stop);
 const inquiry=explorer({stop,select,showSource:reader.showSource,
   canShow:file=>Object.hasOwn(sources,file),title:id=>desc[id]?.[0]||id});
 makeResizable();
 let current,drag=null;
 const rail=$('rail');
 function progress(ratio){
   $('fill').style.transform='scaleX('+ratio+')';
   $('head').style.transform='translateX('+(ratio*100)+'%)';
 }
 function sync(){
   const isReview=review&&expanded;
   if(!expanded)inquiry.setStep(null);
   $('inspector').hidden=!expanded;
   $('return').hidden=!isReview;
   $('dock').classList.toggle('closed',small);
   $('dock').classList.toggle('expanded',expanded);
   document.body.classList.toggle('review',expanded);
   $('history').hidden=!runs.length;
   $('idle').hidden=!!runs.length;
   $('demo').hidden=expanded||!$('journal').hidden;
   $('welcome').hidden=expanded;
   $('data').hidden=!expanded;
   $('surface').inert=small;
   tools.hidden=!expanded;
   $('duration').hidden=!expanded;
   const label=small?'展开侧栏':'收起侧栏';
   for(const b of [$('fold'),$('brand')]){
     b.title=label;b.setAttribute('aria-label',label);
     b.setAttribute('aria-expanded',String(!small))
   }
   if(!expanded&&!small)reader.display('web/login.js',0);
   if(!isReview)revisit(null);
 }
 function stop(){
   if(!clock&&$('play').textContent==='回放')return;
   clearTimeout(clock);clock=0;
   $('play').innerHTML=ico('play')+'回放';
   $('play').title='慢放这次登录';
   $('play').setAttribute('aria-label',$('play').title);
 }
 function returnToSite(){
   stop();review=false;revisit(null);
   if(mobile.matches){small=true;expanded=false}
   else if(live){load(live,false,true)}
   else {expanded=false;active=null;$('sessions').value=''}
   sync();
 }
 function select(i,original=false){
   index=Math.min(active.steps.length-1,Math.max(0,Number(i)));
   inquiry.setStep(active,index);
   const step=active.steps[index],n=active.steps.length;
   current=step;
   review=!(original||(active===live&&index===n-1));
   $('return').hidden=!review;
   if(review){
     $('return').title='正在回看：'+desc[step.id][0];
     revisit(step.view);
   }else revisit(null);
   $('position').textContent=(index+1)+' / '+n;
   $t.value=index;$t.setAttribute('aria-valuetext','第 '+(index+1)+' 步，'+desc[step.id][0]);
   if(!drag)progress(index/(n-1));
   $('head').dataset.label=index+1;
   $('ticks').querySelectorAll('button').forEach((el,j)=>{
    el.classList.toggle('done',j<index);
    el.setAttribute('aria-pressed',String(j===index));
   });
   $('prev').disabled=index===0;$('next').disabled=index===n-1;
   $('stepSelect').value=String(index);
   reader.display(step.file,step.line);
   $('annotation').textContent=desc[step.id][2];
   $('flow').textContent=desc[step.id][1];
   const peer=step.id==='receive'&&step.value.status!==200?'reject':links[step.id];
   const dest=active.steps.findIndex(s=>s.id===peer);
   $('pair').hidden=dest<0;
   $('handoff').replaceChildren();
   if(dest>=0){
     $('pair').innerHTML=dest>index?labels[peer]+ico('arrow',15):ico('back',15)+labels[peer];
     $('pair').onclick=()=>{stop();select(dest)};
     for(const pos of [Math.min(index,dest),Math.max(index,dest)]){
       const point=active.steps[pos],button=document.createElement('button');
       button.textContent=point.file+':'+point.line;
       button.setAttribute('aria-current',String(pos===index));
       button.title=desc[point.id][0];
       button.onclick=()=>{stop();select(pos)};
       if($('handoff').childElementCount)$('handoff').insertAdjacentHTML('beforeend',ico('arrow',15));
       $('handoff').append(button);
     }
   }
   showRoute(step);
   showFacts(step);
 }
 function play(){
   if(clock){stop();return}
   if(index===active.steps.length-1)select(0);
   $('play').innerHTML=ico('pause')+'暂停';$('play').title='暂停';$('play').setAttribute('aria-label','暂停');
   function tick(){
     select(index+1);
     if(index===active.steps.length-1)stop();
     else clock=setTimeout(tick,wait[rate]);
   }
   clock=setTimeout(tick,wait[rate]);
 }
 function load(run,slow=false,original=false){
   stop();active=run;expanded=true;small=false;
   const n=run.steps.length;
   rail.style.setProperty('--n',n);
   $t.max=n-1;
   $('stepSelect').replaceChildren(...run.steps.map((s,i)=>new Option((i+1)+'  '+desc[s.id][0],i)));
   $('ticks').innerHTML=run.steps.map((s,i)=>'<button data-step="'+i+'" aria-label="'+desc[s.id][0]+'" title="'+(i+1)+' · '+desc[s.id][0]+'"><span>'+desc[s.id][0]+'</span></button>').join('');
   $('ticks').querySelectorAll('button').forEach((btn,i)=>btn.onclick=()=>{stop();select(i)});
   $('duration').textContent=run.duration+' ms';
   $('sessions').value=run.number;
   select(slow?0:n-1,original&&!slow);sync();
   if(slow)play();
 }
 function options(){
   $('sessions').replaceChildren(...runs.map(r=>new Option('#'+r.number+' '+r.title,r.number)));
 }
 $('sessions').onchange=()=>{
   const run=runs.find(r=>r.number===Number($('sessions').value));
   if(run)load(run);
 };
 $('return').onclick=returnToSite;
 $('stepSelect').onchange=e=>{stop();select(+e.target.value)};
 $t.oninput=()=>{stop();select($t.value)};
 // Keep the slider continuous under the pointer. Repaint the evidence only
 // when crossing a step boundary. The native range retains keyboard controls.
 function scrub(e){
   const ratio=Math.max(0,Math.min(1,(e.clientX-drag.left)/drag.width));
   const nearest=Math.round(ratio*(active.steps.length-1));
   if(nearest!==index)select(nearest);
   progress(ratio);
 }
 rail.addEventListener('pointerdown',e=>{
   if(e.button!==0||drag||!e.isPrimary)return;
   e.preventDefault();
   stop();
   const bounds=$('progress').getBoundingClientRect();
   drag={id:e.pointerId,left:bounds.left,width:bounds.width};
   rail.classList.add('drag');
   rail.setPointerCapture(e.pointerId);
   $t.focus({preventScroll:true});
   scrub(e);
 });
 rail.addEventListener('pointermove',e=>{if(e.pointerId===drag?.id)scrub(e)});
 function settle(e){
   if(e.pointerId!==drag?.id)return;
   if(e.type==='pointerup')scrub(e);
   drag=null;
   rail.classList.remove('drag');
   progress(index/(active.steps.length-1));
 }
 for(const type of ['pointerup','pointercancel','lostpointercapture'])rail.addEventListener(type,settle);
 $('play').onclick=play;
 $('prev').onclick=()=>{stop();select(index-1)};
 $('next').onclick=()=>{stop();select(index+1)};
 $('speed').onclick=()=>{rate=(rate+1)%rates.length;$('speed').textContent=rates[rate];if(clock){stop();play()}};

 $('fold').onclick=()=>{
   stop();small=!small;
   if(small){
     expanded=false;review=false;sync()
   }else if(active){
     expanded=true;select(index);sync();
   }else sync();
 };
 $('brand').onclick=()=>$('fold').click();
 mobile.addEventListener('change',e=>{
  if(!expanded){small=e.matches;sync()}
 });
 $('about').onclick=()=>{stop();$('help').showModal()};
 for(const d of document.querySelectorAll('dialog')){
   d.querySelector('[data-close]').onclick=()=>d.close();
   d.addEventListener('click',e=>{if(e.target===d)d.close()})
 }
 document.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&inquiry.close())return;
   if(e.key==='Escape'&&review&&!document.querySelector('dialog[open]'))returnToSite();
 });
 sync();
 return {
  start(){
    inquiry.setStep(null);
    stop();review=false;revisit(null);
    $('callout').textContent='记录中';$('demo').disabled=true;
    $('sessions').disabled=true;$('fold').disabled=true;
  },
  finish(steps,ms,slow){
    const last=steps.at(-1).id;
    const title=last==='home'?'登录成功':last==='empty'?'输入不全':'登录失败';
    live={number:++count,title,steps,duration:ms.toFixed(1)};
    runs.unshift(live);if(runs.length>8)runs.pop();
    $('demo').disabled=false;$('sessions').disabled=false;$('fold').disabled=false;
    options();load(live,slow,true);
  },
  cancel(){
    $('callout').textContent='连接失败';$('demo').disabled=false;
    $('sessions').disabled=false;$('fold').disabled=false;
  },
  newLogin(){
    stop();live=null;active=null;expanded=false;review=false;small=mobile.matches;
    options();$('sessions').prepend(new Option('回看记录','',true,true));
    $('sessions').value='';sync();
  }
 };
}
