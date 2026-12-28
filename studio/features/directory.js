import {make,btn,icon} from './shell.js';
import {rowsOf,observed} from './projects.js';

export const label=(s,f=s.f)=>s.labels.get(s.features[f].id)||s.features[f].name;
export function scope(s){
 if(s.item?.detached)return s.item.label;
 const [f,j,k]=s.path;
 if(f===undefined)return s.project.name;
 const group=s.features[f].groups[j];
 const detail=k!==undefined?s.item.label:group?.name;
 return label(s)+(detail?' / '+detail:'');
}
export function tree(ui,s,{inspect,directory,edit}){
 // Background test results can refresh the tree while someone is using Tab.
 const focus=ui.$('tree').querySelector('button:focus');
 const focusedKey=focus?.parentElement.querySelector('.item')?.dataset.item;
 const tree=ui.reset('tree'),head=make('div','drow dhead');
 const query=ui.$('filter').value.trim().toLowerCase();
 const kinds=ui.reset('kinds');
 const grouped=s.features.length>24&&s.features.some(f=>f.category==='action')&&s.features.every(f=>f.category);
 kinds.hidden=!grouped;
 const active=grouped&&!query?(s.category||s.features[0].category):'all';
 if(grouped){
   for(const [key,title] of Object.entries({action:'操作',api:'接口',event:'其他入口',all:'全部'})){
     const n=key==='all'?s.features.length:s.features.filter(f=>f.category===key).length;
     if(!n)continue;
     btn(kinds,'',title+' '+n,()=>{
       s.category=key;ui.$('filter').value='';
       tree(ui,s,{inspect,directory,edit});ui.dialog.scrollTop=0;
     },key===active);
   }
 }
 const matches=text=>text.toLowerCase().includes(query);
 let found=0;
 for(const text of ['功能与步骤','代码位置','相关内容',''])head.append(make('span','',text));
 tree.append(head);
 function row(path,name,pos,desc,state=''){
   const level=path.length-1,leaf=level===2,key=path.join('.'),expanded=s.open.has(key);
   const line=make('div','drow '+['feature','group','detail'][level]);line.style.setProperty('--level',level);tree.append(line);
   const b=btn(line,'item','',()=>leaf?inspect(s.features[path[0]].groups[path[1]].items[path[2]],path[0]):directory(path,true),s.path.join('.')===key);
   b.dataset.item=key;
   if(!leaf)b.setAttribute('aria-expanded',expanded);
   const title=make('span','entry');
   for(let i=0;i<level;i++){
      const bar=make('span','lineage');bar.style.setProperty('--parent',i);b.append(bar);
   }
   if(leaf)title.append(make('span','leaf',s.features[path[0]].groups[path[1]].items[path[2]].file.split('.').pop().toUpperCase().slice(0,5)),make('span','leaf-label',name));
   else{
     title.append(icon(expanded?'chevron-down':'chevron-right','twist'));
     if(!level)title.append(icon(expanded?'folder-open':'folder-closed','branch'));
     title.append(make('span','',name));
   }
   b.append(title,make('span','filepos',pos),make('span','role '+state,desc));
   if(level===0){
     const pen=btn(line,'rename','',()=>edit(path[0]));pen.append(icon('pencil'));
     pen.setAttribute('aria-label','重命名'+name);pen.title='重命名功能';
   }else if(leaf){
     const arrow=btn(line,'jump','',()=>inspect(s.features[path[0]].groups[path[1]].items[path[2]],path[0]));arrow.append(icon('arrow-up-right'));arrow.setAttribute('aria-label','打开 '+name+' 的代码')
   }
   if(key===focusedKey)line.querySelector('.'+focus.className)?.focus({preventScroll:true});
   return expanded;
 }

 s.features.forEach((feature,i)=>{
   if(active!=='all'&&feature.category!==active)return;
   const direct=matches(label(s,i)+' '+feature.entry);
   const match=group=>matches(group.name)||group.items.some(item=>matches(item.label+' '+item.file));
   if(!direct&&!feature.groups.some(match))return;
   found++;
   const tests=rowsOf(s,i),n=observed(s,i).length;
   const desc=tests.length?tests.filter(t=>t.ok).length+'/'+tests.length+' 测试通过'+(n?' · '+n+' 条记录':''):
     n?n+' 条记录':feature.entry==='仅源码'?'文件':feature.groups.length+' 个步骤';
   const state=!tests.length?'':tests.every(t=>t.ok)?'pass':'fail';
   if(!row([i],label(s,i),feature.entry,desc,state))return;
   feature.groups.forEach(({name,items},j)=>{
     if(!direct&&!match(feature.groups[j]))return;
     const files=[...new Set(items.map(it=>it.file))];
     if(!row([i,j],name,files.length===1?files[0]:files.length+' 个文件',items.length+' 处代码'))return;
     items.forEach(({file,start,end,label},k)=>{
       if(!direct&&!matches(name)&&!matches(label+' '+file))return;
       row([i,j,k],label,file+':'+start+(end===start?'':'–'+end),'查看代码');
     });
   });
 });
 ui.$('found').textContent=query?'匹配 '+found+' 个入口':'';
 if(!found)tree.append(make('div','padded','没有匹配项。换一个名称或清空查找框。'));
}

export function breadcrumb(ui,s,{directory}){
 const bar=ui.reset('bread'),[f,j,k]=s.path;
 const count=ui.$('count');
 count.hidden=s.view!=='tree';
 if(!count.hidden){
   const suffix=s.features.every(x=>x.entry==='仅源码')?'仅显示源码':s.features.length+(s.features.every(f=>f.category)?' 个入口':' 个功能');
   count.textContent=suffix+' · '+Object.keys(s.project.sources).length+' 个文件';
 }
 bar.hidden=!s.path.length&&!s.item?.detached&&s.view==='tree';
 if(bar.hidden)return;
 bar.append(make('span','scope','提问范围'));
 function crumb(title,path){
   if(path.length)bar.append(icon('chevron-right'));
   const b=btn(bar,'',title,()=>directory(path));
   if(path.length===s.path.length&&!s.item?.detached)b.classList.add('here');
 }
 crumb('整个项目',[]);
 if(s.item?.detached)bar.append(icon('chevron-right'),make('span','here',s.item.label));
 if(f!==undefined)crumb(label(s),[f]);
 if(j!==undefined)crumb(s.features[f].groups[j].name,[f,j]);
 if(k!==undefined)bar.append(icon('chevron-right'),make('span','here',s.item.label));
}
