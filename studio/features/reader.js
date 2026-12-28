import {color} from './highlight.js';
import {make,btn} from './shell.js';
import {rowsOf,observed,flatten} from './projects.js';
import {flowModel,renderGraph} from './diagrams.js';
import {isNative} from './indexer-native.js';


export function blocks(s){
 const list=flatten(s.features[s.f]);
 const selected=s.item;
 if(selected.detached)return [{...selected,hot:[selected.focus,selected.focus]}];
 const byKey=id=>list.find(i=>i.key===id);
 const out=[];
 const add=(item,hot=[],label=item?.label)=>{
   if(!item||out.some(r=>r.file===item.file&&r.start===item.start&&r.end===item.end))return;
   out.push({...item,hot,label});
 };
 const key=selected.key;
 const group=s.features[s.f].groups[s.path[1]];
 if(isNative(selected.file)){
   const pair=group?.items[0]?.kind==='call'?group.items:[selected];
   for(const item of pair)add(item,[item.focus,item.focus]);
 }else if(s.special&&s.project.id==='reading'&&s.f<3&&key){
   const target={input:[10,13],book:[14,14],missing:[15,19],read:[20,20],calc:[20,20],gate:[21,21],save:[21,21],view:[22,27]};
   add(byKey('calc'),target[key],'update(increment)');
   if(['input','book','missing'].includes(key))add(byKey(key==='input'?key:'book'),key==='missing'?[]:[selected.focus,selected.focus]);
   else add({...byKey('read'),start:1,end:6},key==='save'?[4,6]:key==='read'?[1,3]:[],'read · save');
 }else{
   add(selected,[selected.focus,selected.focus]);
   add(list[0]);
   for(const item of list)if(out.length<3&&item.file!==selected.file)add(item);
 }
 return out;
}

export function reader(ui,s,{inspect,go,source,update}){
 const {$,reset}=ui;
 const selected=s.item,feature=s.features[s.f],indexed=flatten(feature);
 const pane=reset('editor');
 const sample=rowsOf(s)[s.t];
 const pool=s.project.id==='pool';
 const record=observed(s).find(r=>r.id===s.traceId);
 const list=blocks(s);
 const nav=reset('sequence');
 const measured=sample&&!record&&s.special&&!selected.detached;
 $('map').hidden=!measured;nav.hidden=!!measured;
 $('example').textContent=record?.title||sample?.label||'';
 $('path-title').textContent=record?'操作记录':sample?'执行路径':'关联代码';
 const jump=(file,line)=>{
   const target=indexed.find(i=>i.file===file&&i.focus===line);
   if(target)inspect(target,s.f);else source(file,line);
 };
 for(const part of list){
   const {file,hot,label}=part;
   const native=isNative(file);
   const lines=s.project.sources[file].split(/\r?\n/);
   const pinned=s.ref?.file===file&&s.ref.line>=part.start&&s.ref.line<=part.end;
   const at=pinned?s.ref.line:part.focus;
   const whole=s.full===file;
   const start=whole?1:Math.max(part.start,Math.min(at-16,part.end-59));
   const end=whole?lines.length:Math.min(part.end,start+59);
   const title=make('div','strip file');
   title.append(make('span','js',file.split('.').pop().toUpperCase().slice(0,5)),
     make('strong','',file),make('small','',end===start?start:start+'–'+end),make('span','',label));
   if(lines.length>end||start>1||whole)btn(title,'',whole?'收起文件':'完整文件',()=>{s.full=whole?null:file;update()});
   const body=make('div','source');
   const pageSize=240;
   const append=(first,last,before=null)=>{
     const frag=document.createDocumentFragment();
     for(let line=first;line<=last;line++){
       const value=lines[line-1]||'';
       const active=pinned?s.ref.line===line:hot[0]<=line&&line<=hot[1];
       const el=make('div','line'+(active?' hot':''));
       const code=make('mark');
       if(value.length>2500)code.textContent=value;else code.innerHTML=color(value,native);
       el.append(make('span','ln',line),code);
       if(value.trim()){
         el.dataset.node=line;
         el.onclick=()=>{if(!window.getSelection()?.toString())jump(file,line)};
       }
       frag.append(el);
     }
     body.insertBefore(frag,before);
   };
   // Large files render adjacent pages on demand to keep navigation responsive.
   const low=whole?Math.max(1,at-80):start,high=Math.min(end,low+pageSize-1);
   if(low>1&&whole){
     let edge=low;
     const prev=btn(body,'link','查看前面的代码',()=>{
       const next=Math.max(1,edge-pageSize);append(next,edge-1,prev.nextSibling);
       edge=next;if(edge===1)prev.remove()
     });
   }
   append(low,high);
   if(high<end){
     let edge=high;
     const next=btn(body,'link','查看更多代码',()=>{
       const last=Math.min(end,edge+pageSize);append(edge+1,last,next);
       edge=last;if(edge===end)next.remove()
     });
   }
   pane.append(title,body);
   if(whole)break;
 }
 if(measured){
   return renderGraph(ui,flowModel(pool,sample,s.f),selected.key,id=>{
     go(id,s.f);
     $('node-'+id)?.focus({preventScroll:true});
   });
 }
 if(selected.detached){
   $('path-title').textContent='文件位置';$('example').textContent='';
   const runs=s.execution?.cases.filter(r=>r.file===selected.file)||[];
   for(const row of runs)btn(nav,'',row.label,()=>source(row.file,row.line,true),row.line===selected.focus);
   if(!runs.length)nav.append(make('span','status',selected.label));
 }else if(record){
   record.steps.forEach(({file,line,title,values},i)=>{
     const b=btn(nav,'','',()=>source(file,line),file===selected.file&&line===(s.ref?.line??selected.focus));
     b.disabled=!Object.hasOwn(s.project.sources,file);
     const fields=Object.entries(values||{}).slice(0,3).map(([k,v])=>k+'：'+String(v).slice(0,65));
     const cell=make('div','',title);
     if(fields.length)cell.append(make('small','status',' · '+fields.join('，')));
     b.append(make('span','',i+1),cell);
   });
 }else{
   for(const group of feature.groups){
     nav.append(make('strong','status',group.name));
     for(const item of group.items){
       const b=btn(nav,'',item.label,()=>inspect(item,s.f),item===selected);
       b.append(make('span','',item.file+':'+item.focus));
     }
   }
 }
}
