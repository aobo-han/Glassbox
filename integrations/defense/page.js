import {native} from '../../studio/features/indexer-native.js';
import {collectSources,isNative,excluded} from '../../studio/features/source-files.js';
import {sourceText} from '../../studio/features/source-text.js';
import {color} from '../../studio/features/highlight.js';
import {defensePrompt} from '../../studio/features/defense.js';

const $=id=>document.getElementById(id);
const first=f=>f.groups[0].items[0];
const labels={function:'函数定义',source:'源文件',input:'读取输入',output:'输出结果',branch:'判断或循环',call:'可能调用'};
let project,features,current,selected,lines,whole;
function element(tag,text,cls){
  const node=document.createElement(tag);
  node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
function option(host,caption,hint,pressed,click){
  const button=document.createElement('button');
  button.append(element('strong',caption),element('small',hint));
  button.setAttribute('aria-pressed',pressed);
  button.onclick=click;
  host.append(button);
}
function notice(message=''){
  $('notice').hidden=!message;
  $('notice').textContent=message;
}
function resetPreview(){
  $('prepare').textContent='预览答辩练习';
  $('prepare').setAttribute('aria-expanded','false');
  $('handoff').hidden=true;
  $('material').value='';
  $('feedback').textContent='';
}
function directory(){
  const list=$('list'),query=$('search').value.trim().toLowerCase();
  list.replaceChildren();
  for(const f of features){
    const item=first(f);
    if(!(f.name+' '+item.file).toLowerCase().includes(query))continue;
    option(list,f.name,f.entry,f===current,()=>choose(f));
    if(list.childElementCount===150&&features.length>150){
      list.append(element('p','显示前 150 项，可输入名称缩小范围。'));break;
    }
  }
  if(!list.childElementCount)list.append(element('p','没有匹配项，请换个名称或清空搜索。'));
}
function renderCode(){
  const root=$('code'),item=first(current),focus=selected.focus;
  const start=whole?1:item.start,end=whole?lines.length:item.end;
  $('location').textContent=item.file+':'+focus;
  $('whole').hidden=item.start===1&&item.end===lines.length;
  $('whole').setAttribute('aria-pressed',whole);
  $('whole').textContent=whole?'只看函数':'完整文件';
  root.replaceChildren();
  // Bound the DOM even for generated sources. Preserve physical line numbers.
  let low=Math.max(start,focus-80),high=Math.min(end,focus+160);
  function page(a,b,before=null){
    const slice=document.createDocumentFragment();
    for(let i=a;i<=b;i++){
      const row=element('div','','line'+(i===focus?' hot':''));
      const text=lines[i-1];
      const cell=element('span',text);
      if(text.length<=2500)cell.innerHTML=color(text,true);
      const number=element(text.trim()?'button':'span',i,'ln');
      if(text.trim()){
        number.title='从第 '+i+' 行练习';
        number.setAttribute('aria-label',number.title);
        number.onclick=()=>{
          const spot=current.groups.flatMap(g=>g.items).find(m=>m.file===item.file&&m.focus===i&&(m===item||m.kind!=='function'));
          const within=i>=item.start&&i<=item.end;
          const anchor=within?item:{...item,start:1,end:lines.length,label:item.file};
          focusOn(spot||{...anchor,kind:'line',focus:i});
          $('code').querySelector('.hot .ln').focus({preventScroll:true});
        };
      }
      row.append(number,cell);
      slice.append(row);
    }
    root.insertBefore(slice,before);
  }
  const up=element('button','查看前面的代码'),down=element('button','查看更多代码');
  if(low>start)root.append(up);
  page(low,high);
  if(high<end)root.append(down);
  up.onclick=()=>{
    const begin=Math.max(start,low-240),height=root.scrollHeight;
    page(begin,low-1,up.nextSibling);low=begin;
    if(low===start)up.remove();
    root.scrollTop+=root.scrollHeight-height;
  };
  down.onclick=()=>{
    const last=Math.min(end,high+240);
    page(high+1,last,down);high=last;
    if(high===end)down.remove();
  };
  const top=root.querySelector('.hot').getBoundingClientRect().top-root.getBoundingClientRect().top;
  root.scrollTop+=top-root.clientHeight/3;
}
function focusOn(item){
  resetPreview();notice();
  selected=item;
  const steps=$('steps'),target=$('target');
  steps.replaceChildren();target.replaceChildren();target.hidden=true;
  const spots=current.groups.flatMap(g=>g.items[0].kind==='call'?[g.items[0]]:g.items);
  for(const mark of spots.sort((a,b)=>a.focus-b.focus)){
    const label=labels[mark.kind]+(['call','branch','input','output'].includes(mark.kind)?' '+mark.label.split(' · ')[0]:'');
    option(steps,label,'第 '+mark.focus+' 行',mark===selected,()=>focusOn(mark));
  }
  if(item.kind==='call'){
    const def=current.groups.find(g=>g.items[0]===item).items[1];
    const next=features.find(f=>first(f).file===def.file&&first(f).focus===def.focus&&first(f).label===def.label);
    if(next){
      target.hidden=false;
      target.append(element('p','同名定义，需核对参数和作用域。'));
      const jump=element('button','查看 '+def.file+':'+def.focus+' →');
      jump.onclick=()=>{$('search').value='';choose(next)};
      target.append(jump);
    }
  }
  $('scope').textContent=item.kind==='line'?'练习第 '+item.focus+' 行':'练习 '+current.name;
  renderCode();
}
function choose(feature){
  current=feature;whole=false;
  lines=project.sources[first(feature).file].split('\n');
  directory();focusOn(first(feature));
}
function load(snapshot){
  const result=native(snapshot.sources);
  if(!result.features.length)throw Error('请重新选择含有 C 或 C++ 源码的文件或文件夹。');
  project=snapshot;features=result.features;
  $('name').textContent=project.name;
  $('info').textContent=Object.keys(project.sources).length+' 个文件 · '+result.symbols.length+' 个函数';
  $('search').value='';$('question').value='';
  choose(features[0]);
}
async function pick(input){
  const files=Array.from(input.files);
  if(!files.length)return;
  input.value='';
  $('pick').disabled=$('open').disabled=true;
  notice('正在本机读取源码…');
  try{
    const set=collectSources(),paths=[];
    for(const file of files){
      const key=file.webkitRelativePath?.split('/').slice(1).join('/')||file.name;
      if(!isNative(key)||excluded(key))continue;
      set.add(key,file.size);
      paths.push([key,file]);
    }
    if(!paths.length)throw Error('没找到 C 或 C++ 源码，请选择 .c、.cpp 或头文件。');
    for(const [key,file] of paths)set.put(key,sourceText(key,await file.arrayBuffer()));
    load(set.finish(files[0].webkitRelativePath?.split('/')[0]||paths[0][0]));
  }catch(e){notice('未切换项目：'+e.message)}
  finally{$('pick').disabled=$('open').disabled=false}
}
$('pick').onclick=()=>$('files').click();
$('open').onclick=()=>$('folder').click();
for(const id of ['files','folder'])$(id).onchange=()=>pick($(id));
$('whole').onclick=()=>{
  whole=!whole;
  const item=first(current);
  if(!whole&&(selected.focus<item.start||selected.focus>item.end))focusOn(item);
  else renderCode();
};
$('search').oninput=directory;
$('question').oninput=resetPreview;
$('prepare').onclick=()=>{
  if(!$('handoff').hidden)return resetPreview();
  try{
    const items=selected===first(current)?current.groups.flatMap(g=>g.items):
      selected.kind==='call'?current.groups.find(g=>g.items[0]===selected).items:[selected];
    const scope=(selected.kind==='line'?'':current.name+' · ')+selected.file+':'+selected.focus;
    $('material').value=defensePrompt({project,items,scope,
      question:$('question').value});
    $('prepare').textContent='收起预览';
    $('prepare').setAttribute('aria-expanded','true');
    $('handoff').hidden=false;
    $('handoff').scrollIntoView({block:'nearest'});
  }catch(e){notice(e.message)}
};
$('material').oninput=()=>{$('feedback').textContent=''};
$('copy').onclick=async()=>{
  const field=$('material'),value=field.value;
  if(!value.trim())return $('feedback').textContent='请先填写练习内容。';
  try{
    await navigator.clipboard.writeText(value);
    if(field.value===value)$('feedback').textContent='已复制，粘贴到助手里开始练习。';
  }catch{
    if(field.value!==value)return;
    field.select();$('feedback').textContent='已选中全文，请手动复制。';
  }
};

const demo=collectSources();
demo.put('main.cpp',`#include <iostream>
#include "score.hpp"

int main() {
    int score;
    std::cout << "请输入成绩：";
    if (!(std::cin >> score)) {
        std::cout << "请输入数字";
        return 1;
    }

    auto result = grade(score);
    std::cout << result << std::endl;
    return 0;
}`);
demo.put('score.hpp',`inline const char* grade(int score) {
    if (score < 0 || score > 100) return "无效成绩";
    if (score >= 60) return "及格";
    return "未及格";
}`);
load(demo.finish('示例 · 成绩判断'));
