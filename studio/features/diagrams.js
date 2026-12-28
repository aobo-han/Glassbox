import {make,btn} from './shell.js';

// These two annotated diagrams accompany the versioned, instrumented examples.
// Timing values and the active branch come exclusively from completed runs.
const node=(id,text,x,y,width,active=true,cls='',detail='')=>[id,text,x,y,width,active,cls,detail];
export function flowModel(pool,c,f){
 if(pool)return poolFlow(c);
 const {before:initial,increment:inc,total,bookId:id,max,writes}=c;
 const has=!!writes;
 const x=37;
 return {
 nodes:[
   node('input','update('+inc+')',x,7,61,true,'cap',f===0?'表单提交':f===1?'切换书目':'页面载入'),
   node('book','findBook(id)',x,21,61,true,'',id+' · '+max+' 页'),
   node('missing','返回',86,21,23,false,'','无书'),
   node('read','read(id) → '+(initial??0),x,35,61),
   node('calc','total = '+total,x,49,61,true,'','min('+max+', '+(initial??0)+' + '+inc+')'),
   node('gate','increment > 0',x,63,61,true,'test'),
   node('save','save(id, '+total+')',x,77,61,has,'',has?'写入 '+writes+' 次':'未执行'),
   node('view',total+' / '+max+' 页',x,92,61,true,'cap',total===max?'已读完':'还剩 '+(max-total)+' 页')
 ],
 edges:[['input','book'],['book','missing',false,'across'],['book','read'],['read','calc'],['calc','gate'],['gate','save',has,'down','是'],['save','view',has],['gate','view',!has,'bypass','否']]
 };
}
function poolFlow({workers:w,locked:lock,overlap,queue:q,inside:h}){
 return {nodes:[
  node('export','/export',26,8,45,overlap,'cap',overlap?'导出':'未发起导出'),
  node('search','/search',74,8,45,true,'cap','搜索'),
  node('pool','ThreadPoolExecutor',50,25,83,true,'',w+' 个线程'),
  node('work','export()',26,45,45,overlap,'',overlap?'占用约 250 ms':'未执行'),
  node('access','search()',74,45,45,true,'','排队 '+q+' ms'),
  node('resource',lock?'Lock()':'nullcontext()',50,65,80,true,'test',lock?'搜索等锁 '+h+' ms':'未启用锁'),
  node('response','HTTP 204',50,86,64,true,'cap','请求完成')
 ],edges:[['export','pool',overlap,'merge'],['search','pool',true,'merge'],['pool','work',overlap,'split'],['pool','access',true,'split'],['work','resource',overlap,'merge'],['access','resource',true,'merge'],['resource','response']]};
}

export function renderGraph({$,reset},graph,sel,focusNode){
 const host=reset('nodes');
 for(const [id,label,x,y,w,on,kind,caption] of graph.nodes){
   const b=btn(host,'node '+kind+(on?'':' unused'),label,()=>focusNode(id,true),sel===id);
   b.id='gr-node-'+id;Object.assign(b.style,{left:x+'%',top:y+'%',width:w+'%'});
   b.setAttribute('aria-label',label+' '+caption+(on?'，查看源码':'，本次未经过，查看源码'));
   if(caption)b.append(make('small','',caption));
 }
 draw();
 const observer=new ResizeObserver(draw);observer.observe($('map'));
 return ()=>observer.disconnect();
function draw(){
 if(!graph)return;
 const el=$('map'),svg=el.querySelector('svg'),box=el.getBoundingClientRect();
 if(!box.width)return;
 function rect(key){
  const pos=$('node-'+key).getBoundingClientRect();
  return {x:pos.left-box.left+pos.width/2,y:pos.top-box.top+pos.height/2,t:pos.top-box.top,l:pos.left-box.left,r:pos.right-box.left,b:pos.bottom-box.top};
 }
 const tag=(type,properties)=>{
   const n=document.createElementNS('http://www.w3.org/2000/svg',type);
   for(const [k,v] of Object.entries(properties))n.setAttribute(k,v);
   svg.append(n);return n;
 };
 svg.replaceChildren();
 for(const [a,b,on=true,kind='down',label] of graph.edges){
   const p=rect(a),q=rect(b),side=kind==='bypass'||kind==='across';
   const x=kind==='bypass'?box.width*.86:p.x;
   const color=on?'var(--green)':'var(--faint)';
   let d='M '+p.x+' '+p.b+' V '+(q.t-4);
   if(kind==='across')d='M '+p.r+' '+p.y+' H '+(q.l-4);
   if(kind==='bypass')d='M '+p.r+' '+p.y+' H '+(x-6)+' q 6 0 6 6 V '+(q.y-6)+' q 0 6 -6 6 H '+(q.r+4);
   if(kind==='merge'||kind==='split'){
     const dest=kind==='merge'?q.x+(p.x<q.x?-17:17):q.x;
     d='M '+(kind==='merge'?p.x:q.x)+' '+p.b+' V '+((p.b+q.t)/2)+' H '+dest+' V '+(q.t-4);
   }
   tag('path',{d,stroke:color,'stroke-width':on?1.55:1.1,fill:'none','stroke-dasharray':on?'none':'4 3','stroke-linejoin':'round'});
   const ax=side?(kind==='across'?q.l:q.r):kind==='merge'?q.x+(p.x<q.x?-17:17):q.x;
   const ay=side?q.y:q.t;
   tag('path',{d:'M-3.3 -5.5 L0 0 L3.3 -5.5Z',transform:'translate('+ax+' '+ay+') rotate('+(side?(kind==='across'?-90:90):0)+')',fill:color});
   if(label)tag('text',{x:x+7,y:(p.b+q.t)/2+4,fill:color,'font-size':11.5}).textContent=label;
 }
}
}
export function architecture(panel,s,inspect){
 const p=s.project.id==='pool',focus=s.path.length?s.f:null;
 const map=make('div','architecture');panel.append(map);
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');map.append(svg);
 const boxes={},edges=[];
 function block(id,col,row,name,sub,fn,on=true,major=false){
  const el=btn(map,'unit'+(on?' on':'')+(major?' hub':''),'',fn);
  el.style.gridArea=row+' / '+col;
  el.append(make('strong','',name),make('span','',sub));boxes[id]=el;
 }
 const f=focus??0;
 (p?['操作','共用线程池','任务与资源']:['功能入口','共用逻辑','依赖与输出']).forEach((name,i)=>{
    const label=make('div','archLabel',name);label.style.gridArea='1 / '+(i+1);map.append(label)
 });
 s.features.slice(0,p?2:3).forEach((feature,i)=>{
   const name=s.labels.get(feature.id)||feature.name;
   const id='f'+i,on=focus===null||i===focus;
   block(id,1,2+i,name,(p?['/search','/export']:['submit','change','load'])[i],()=>inspect(p?(i?'export':'search'):'input',i),on);
   edges.push([id,'hub',on]);
 });
 if(!p){
  block('hub',2,3,'update()','main.js:10',()=>inspect('calc',f),true,true);
  [['book','查找书目','findBook(id)'],['read','读取进度','read(id)'],['save','保存进度','新增 > 0 时写入'],['view','更新页面','output']].forEach(([id,label,sub],i)=>{
    const on=id!=='save'||!f;
    block(id,3,2+i,label,sub,()=>inspect(id,id==='save'?0:f),on);
    edges.push(['hub',id,on])
  });
 }else{
   block('hub',2,3,'工作线程池','ThreadPoolExecutor',()=>inspect('pool',f),true,true);
   [['access','搜索任务','search()'],['work','导出任务','export()']].forEach(([id,label,sub],i)=>{
     const on=focus===null||i===focus;
     block(id,3,2+i,label,sub,()=>inspect(id,i),on);edges.push(['hub',id,on])
   });
   block('resource',2,4,'共享资源','Lock / nullcontext',()=>inspect('resource',f));
   edges.push(['access','resource',focus!==1],['work','resource',focus!==0]);
 }
 function paint(){
   const box=map.getBoundingClientRect();if(!box.width)return;svg.replaceChildren();
   for(const [src,dst,on] of edges){
    const a=boxes[src].getBoundingClientRect(),b=boxes[dst].getBoundingClientRect();
    const back=b.left<a.left;
    const x1=(back?a.left:a.right)-box.left,x2=(back?b.right:b.left)-box.left;
    const y1=a.top-box.top+a.height/2,y2=b.top-box.top+b.height/2;
    const mid=(x1+x2)/2;
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d','M'+x1+' '+y1+' C'+mid+' '+y1+' '+mid+' '+y2+' '+x2+' '+y2+' m'+(back?5:-5)+' -3 l'+(back?-5:5)+' 3 l'+(back?5:-5)+' 3');
    path.setAttribute('stroke',on?'var(--mid)':'var(--faint)');path.setAttribute('fill','none');path.setAttribute('stroke-width',on?'1.6':'1');
    if(!on)path.setAttribute('stroke-dasharray','3 3');
    svg.append(path)
   }
 }
 paint();const archWatch=new ResizeObserver(paint);archWatch.observe(map);
 return ()=>archWatch.disconnect();
}

export function threads(panel,s,sample,inspect){
 const f=s.f,p=s.project.id==='pool',current=()=>s.labels.get(s.features[f].id)||s.features[f].name;
 const lanes=make('div','lanes');panel.append(lanes);
 function lane(name,small,items){
   const row=make('div','lane'),label=make('div','title',name),rail=make('div','rail');
   label.append(make('small','',small));row.append(label,rail);lanes.append(row);
   for(const [a,b,title,key,cl=''] of items){
     const el=btn(rail,cl,title,()=>inspect(key,f));el.style.gridColumn=a+' / '+b;
   }
 }
 if(p){
  const {workers:n,locked:lock,queue:q,inside:h,overlap}=sample;
  if(overlap)lane('导出任务','先提交',[[1,3,'export()','export'],[3,5,lock?'持锁约 250 ms':'占用约 250 ms','work','lock']]);
  if(!overlap)lane('搜索任务','单独搜索',[[1,2,'提交','search'],[2,4,'search()','access']]);
  else if(n===1){
    lane('搜索任务','1 个线程',[[2,5,'等待空闲线程 '+q+' ms','pool','wait'],[5,6,'执行','access']]);
  }else{
    lane('搜索任务',n+' 个线程',[[2,3,'提交','search'],[3,lock?5:4,lock?'等锁 '+h+' ms':'执行','resource',lock?'lock':''],...(lock?[[5,6,'继续','access']]:[])]);
  }
  lane('线程池','搜索等待',[[1,3,'排队 '+q+' ms','pool','wait'],[3,6,'开始后等待 '+h+' ms','resource',lock?'lock':'wait']]);
 }else{
  const input=['submit','change','load'][f];
  lane('页面主线程',current(),[[1,2,input,'input'],[2,4,'await findBook(id)','book','wait'],[4,6,'update() 继续','calc']]);
  lane('书目请求','异步调用',[[2,3,'fetch','book'],[3,4,'json()','book']]);
  lane('本地存储','同步调用',[[4,5,'read()','read'],...(f===0?[[5,6,'save()','save']]:[])]);
  lane('页面更新','主线程',[[5,6,'显示进度','view']]);
 }
}
