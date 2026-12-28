import {make,btn,icon} from './shell.js';
import {moduleGraph,folder} from './module-graph.js';

// Edges are membership in the directory, not calls. A shared file need not
// contain a shared site: keep both reverse indexes and count distinct owners.
function relations(s){
  const files=new Map();
  const features=s.features.map((feature,f)=>{
    const entry={f,name:s.labels.get(feature.id)||feature.name,files:new Set(),detail:feature.entry};
    for(const group of feature.groups)for(const item of group.items){
      if(!files.has(item.file))files.set(item.file,{name:item.file,owners:new Set(),sites:new Map()});
      const file=files.get(item.file);
      file.owners.add(entry);
      entry.files.add(file);
      const key=[item.start,item.end,item.focus].join(':');
      if(!file.sites.has(key))file.sites.set(key,new Map());
      file.sites.get(key).set(entry,item);
    }
    return entry;
  });
  return {features,files:[...files.values()].sort((a,b)=>b.owners.size-a.owners.size)};
}

const style=`
.feature-map{padding:15px 20px 20px;display:grid;grid-template-columns:1fr 9% 1fr 9% 1fr;align-items:center}
.feature-map .lane-title{display:flex;align-items:center;gap:6px;min-height:42px;color:var(--low);font-size:13px}
.feature-map .lane-title span{margin-right:auto}
.feature-map .lane-title button{border:1px solid var(--edge);width:28px;background:var(--bg)}
.feature-map .lane-title button:disabled{opacity:.4}
.feature-map .nodes{display:grid;gap:12px}
.feature-map .nodes button{height:62px;display:flex;flex-direction:column;gap:3px;align-items:stretch;text-align:left;background:var(--bg);border:1px solid var(--edge);padding:7px 11px}
.feature-map .nodes button.related{border-color:var(--mid)}
.feature-map .nodes button[aria-pressed=true]{background:var(--soft);border-color:var(--green);color:var(--green)}
.feature-map .nodes button span,.feature-map .nodes button strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.feature-map .nodes button strong{font-weight:600;font-size:13px}
.feature-map .nodes button span{color:var(--low);font-size:12px}
.feature-map .nodes:not(.functions) strong,.feature-map .functions span{font-family:var(--mono)}
.feature-map .files strong{direction:rtl;text-align:left}
.feature-map .nodes button:hover{background:var(--soft)}
.feature-map svg.links{width:100%}
.feature-map .site-pair{display:flex;background:var(--bg);border:1px solid var(--mid);border-radius:6px;align-items:center}
.feature-map .site-pair button{flex:1;border:none;height:60px}
.feature-map .site-pair .owners{flex:none;padding:4px 8px;border-left:1px solid var(--edge);justify-content:center;border-radius:0 5px 5px 0;color:var(--green);font-size:12px}
.feature-map .site-pair .owners[aria-pressed=true]{background:var(--soft)}
.feature-map .links path{stroke:var(--edge);fill:none;stroke-width:1.5;vector-effect:non-scaling-stroke}
.feature-map .links path.on{stroke:var(--mid)}
.arch-mode{margin-left:auto;display:flex;gap:4px}
.arch-mode [aria-pressed=true]{background:var(--soft);box-shadow:inset 0 0 0 1px var(--mid)}
.module-map{padding-top:4px;grid-template-columns:1fr 8% .92fr 8% 1fr}
.module-map .lane-title.center{justify-content:center}
.module-map select{border:1px solid var(--edge);padding:4px;border-radius:5px;background:var(--bg);font:13px var(--mono);max-width:100%}
.module-map .nodes.center button{background:var(--soft);border-color:var(--mid);color:var(--green)}
.module-map .nodes.center button:disabled{color:var(--ink)}
.module-map button[aria-pressed=true]{box-shadow:inset 3px 0 var(--green)}
.module-map .links path{stroke-width:1.8}
.module-map .links path.on{stroke:var(--green)}
.module-sites .strip .site-count{margin-right:auto}
.module-sites .import-site{display:grid;width:100%;grid-template-columns:1fr 88px 1fr;text-align:left;padding:7px 20px;border-bottom:1px solid var(--edge);border-radius:0;font:13px/1.45 var(--mono)}
.module-sites .import-site span:first-child{color:var(--green)}
.module-sites .import-site span:nth-child(2){font-size:12px;color:var(--low)}
@container(max-width:720px){
 .feature-map{padding:8px;grid-template-columns:1fr 10% 1fr}
 .feature-map .lane-title{gap:3px;flex-wrap:wrap;font-size:12px}
 .feature-map .nodes button{padding-inline:6px}
 .feature-map .links.to-sites{display:none}
 .feature-map .sites{grid-column:1/-1!important;grid-row:auto!important}
 .feature-map .nodes.sites{gap:5px}
 .feature-map .nodes.sites button{height:auto;min-height:44px;flex-direction:row;align-items:center;justify-content:space-between}
 .feature-map .nodes.sites button span{flex:none}
 .module-map{grid-template-columns:1fr 3% 1fr;align-items:start}
 .module-map .links{display:none}
 .module-map .lane-title.center{grid-area:1/1/2/2!important;align-self:center}
 .module-map .nodes.center{grid-area:1/3/2/4!important}
 .module-map .lane-title.incoming{grid-area:2/1!important}
 .module-map .lane-title.outgoing{grid-area:2/3!important}
 .module-map .nodes.incoming{grid-area:3/1!important}
 .module-map .nodes.outgoing{grid-area:3/3!important}
 .module-map .nodes{gap:5px}
 .module-map .nodes button{height:50px}
 .module-map .nodes button strong{font-size:12px}
 .module-sites .import-site{grid-template-columns:1fr 63px 1fr;padding-inline:9px;font-size:12px}
 .module-sites .import-site span:nth-child(2){font-size:11px}
}`;

// The two columns have the same row pitch even when a long name is elided.
// SVG scales with its grid cell, so resizing doesn't require an observer.
function links(left,right,edge){
  const count=Math.max(left.length,right.length),height=count*74-12;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.classList.add('links');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('viewBox','0 0 100 '+height);
  svg.setAttribute('height',height);
  svg.setAttribute('preserveAspectRatio','none');
  const y=(list,i)=>31+74*(i+(count-list.length)/2);
  left.forEach((a,i)=>right.forEach((b,j)=>{
    const kind=edge(a,b);
    if(!kind)return;
    const p=document.createElementNS(svg.namespaceURI,'path');
    const from=y(left,i),to=y(right,j);
    p.setAttribute('d','M0 '+from+' C52 '+from+' 48 '+to+' 100 '+to);
    if(kind==='on'){p.classList.add('on');svg.append(p)}else svg.prepend(p);
  }));
  return svg;
}

// A local dependency is a source fact, not an observed call. Collapse files
// to folders and isolate one neighborhood, then open any edge at its import.
const maps=new WeakMap();
export function renderArchitecture(panel,s,open,source){
  panel.append(make('style','',style));
  if(!source)return renderFeatures(panel,s,open);
  if(!maps.has(s))maps.set(s,{graph:moduleGraph(s.project.sources)});
  const state=maps.get(s),{nodes,count}=state.graph;
  if(!count)return renderFeatures(panel,s,open);
  const path=s.path.join('.');
  if(state.path!==path&&(!s.ref||s.ref!==state.anchor)){
    state.path=path;
    state.modules=!path&&nodes.length>1;
    const site=s.item||s.features[s.path[0]]?.groups[0].items[0];
    state.name=site?folder(site.file):null;
    state.sites=null;
  }
  const header=panel.querySelector('.strip')||make('div','strip');
  const caption=header.querySelector('span')||make('span'),options=make('div','arch-mode');
  const body=make('div');
  header.append(caption,options);panel.append(header,body);
  const modules=btn(options,'','模块依赖',()=>show(true));
  const features=btn(options,'','功能关联',()=>show(false));
  function show(mode){
    body.replaceChildren();state.modules=mode;state.path=path;
    modules.setAttribute('aria-pressed',String(mode));
    features.setAttribute('aria-pressed',String(!mode));
    caption.textContent=mode?nodes.length+' 个目录 · '+count+' 处项目内导入与转导出':'源码关联 · 选择位置查看实现';
    if(!mode)return renderFeatures(body,s,open);
    renderModules(body,state,(file,line)=>{
      source(file,line);
      state.anchor=s.ref;
    });
  }
  show(state.modules);
}

function renderModules(body,state,source){
  const {nodes}=state.graph;
  const byName=new Map(nodes.map(n=>[n.name,n]));
  const names=[...byName.keys()].sort();
  const map=make('div','feature-map module-map'),detail=make('div','module-sites');
  body.append(map,detail);
  const select=make('select');
  select.setAttribute('aria-label','中心目录');
  for(const name of names)select.add(new Option(name==='./'?'./ 根目录':name,name));
  select.onchange=()=>center(select.value,true);
  function center(name,restoreFocus){
    const current=byName.get(name)||nodes[0];
    state.name=select.value=current.name;
    const adjacent=side=>[...current[side]].sort(([a,x],[b,y])=>Number(b==='./')-Number(a==='./')||y.length-x.length);
    const left=adjacent('incoming'),right=adjacent('outgoing');
    const matches=rows=>rows.findIndex(([,sites])=>sites===state.sites);
    if(matches(left)<0&&matches(right)<0&&state.sites!==current.inside){
      state.sites=left[0]?.[1]||right[0]?.[1]||current.inside;
    }
    const limit=4;
    function draw(){
      map.replaceChildren();
      const middle=make('div','lane-title center');
      middle.style.gridArea='1 / 3';middle.append(select);
      map.append(middle);
      function node(n,side,visible){
        const list=make('div','nodes '+side);
        list.style.gridArea='2 / '+n;map.append(list);
        for(const [label,sites] of visible){
          const b=btn(list,'','',()=>{
            state.sites=sites;draw();
            map.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
          },state.sites===sites);
          b.title=label;b.disabled=!sites.length;
          b.append(make('strong','',label),make('span','',(n===3?'目录内 ':'')+sites.length+' 处引用'));
        }
      }
      node(3,'center',[[current.name,current.inside]]);
      for(const [side,n,rows,title] of [['incoming',1,left,'引用它'],['outgoing',5,right,'它引用']]){
        const head=make('div','lane-title '+side);
        head.style.gridArea='1 / '+n;
        head.append(make('span','',title+' · '+rows.length));
        map.append(head);
        const page=Math.floor(Math.max(0,matches(rows))/limit);
        if(rows.length>limit)for(const step of [-1,1]){
          const next=rows[(page+step)*limit];
          const b=btn(head,'','',()=>{
            state.sites=next[1];draw();
            map.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
          });
          b.disabled=!next;
          b.setAttribute('aria-label',title+(step<0?'上一页':'下一页'));
          b.append(icon(step<0?'prev':'next'));
        }
        const visible=rows.slice(page*limit,(page+1)*limit);
        node(n,side,visible);
        if(!visible.length)continue;
        const edge=([,sites])=>sites===state.sites?'on':'dim';
        const svg=n===1?links(visible,[current],edge):links([current],visible,(_,v)=>edge(v));
        svg.style.gridArea='2 / '+(n===1?2:4);map.append(svg);
      }
      const first=state.sites[0],from=folder(first.from),to=folder(first.to);
      const strip=make('div','strip');
      strip.append(make('strong','',from+' → '+to),make('span','site-count',state.sites.length+' 处 · 点击查看引用行'));
      if(from!==to){
        const other=from===current.name?to:from;
        btn(strip,'link','查看 '+other+' 的依赖',()=>center(other,true));
      }
      detail.replaceChildren(strip);
      for(const {from,line,to,kind} of state.sites){
        const b=btn(detail,'import-site','',()=>source(from,line));
        b.append(make('span','',from+':'+line),make('span','',kind+' →'),make('span','',to));
      }
    }
    draw();
    if(restoreFocus)select.focus({preventScroll:true});
  }
  center(state.name);
}

const size=5;
function renderFeatures(panel,s,open){
  const {features,files}=relations(s);
  if(!files.length){panel.append(make('div','empty','当前目录没有可定位的源码。'));return}
  const initial=s.path.length?features[s.f]:null;
  const group=initial&&s.features[s.f].groups[s.path[1]];
  const location=group?.items[s.path[2]]||group?.items[0];
  let focus=initial,reverse=false,site=null;
  let file=files.find(v=>v.name===location?.file)||files.find(v=>v.owners.has(focus))||files[0];
  const pages=[Math.floor((focus?.f||0)/size),0,0];
  const strip=make('div','strip'),map=make('div','feature-map');
  panel.append(strip,map);

  function draw(refocus){
    const left=site?[...site.keys()]:reverse?[...file.owners]:features;
    const middle=focus?files.filter(v=>v.owners.has(focus)):files;
    pages[1]=Math.floor(middle.indexOf(file)/size);
    const sites=[...file.sites.values()].filter(v=>!focus||v.has(focus)).map(owners=>{
      const owner=focus||(owners.has(initial)?initial:owners.keys().next().value);
      return {owner,item:owners.get(owner),owners};
    }).sort((a,b)=>b.owners.size-a.owners.size||a.item.focus-b.item.focus);
    if(!refocus&&location)pages[2]=Math.max(0,Math.floor(sites.findIndex(v=>v.item===location)/size));
    if(refocus==='owners')pages[2]=Math.floor(sites.findIndex(v=>v.owners===site)/size);
    const sets=[left,middle,sites],visible=sets.map((list,i)=>list.slice(pages[i]*size,(pages[i]+1)*size));
    const [front,center,back]=visible;
    map.replaceChildren();
    const all=btn(strip,'link','全部关联',()=>{
      focus=null;reverse=false;site=null;file=files[0];pages.fill(0);draw('all');
    },!focus&&!reverse);
    all.dataset.key='all';
    const selected=make('strong','',file.name+(site?':'+site.values().next().value.focus:''));
    const info=make('span','',(site||file.owners).size+' 个功能关联 · 仅按目录归类');
    info.setAttribute('role','status');
    strip.replaceChildren(all,selected,info);

    function lane(n,title,cls,render){
      const head=make('div','lane-title '+cls),body=make('div','nodes '+cls);
      head.style.gridArea='1 / '+(2*n+1);body.style.gridArea='2 / '+(2*n+1);
      head.append(make('span','',title+' '+sets[n].length));
      const max=Math.ceil(sets[n].length/size);
      if(max>1)for(const step of [-1,1]){
        const turn=btn(head,'','',()=>{
          pages[n]+=step;
          if(n===0&&focus){
            focus=left[pages[0]*size];
            if(!focus.files.has(file))file=focus.files.values().next().value;
            pages[2]=0;
          }
          if(n===1){
            file=middle[pages[1]*size];site=null;
            pages[0]=Math.floor((focus?.f||0)/size);pages[2]=0;
          }
          draw('lane'+n);
        });
        turn.disabled=pages[n]+step<0||pages[n]+step>=max;
        turn.setAttribute('aria-label',title+(step<0?'上一页':'下一页')+'，当前第 '+(pages[n]+1)+' 页，共 '+max+' 页');
        turn.append(icon(step<0?'prev':'next'));
      }
      visible[n].forEach((row,index)=>{
        const [name,detail,click,active,related]=render(row);
        const shared=n===2&&row.owners.size>1;
        const box=shared?make('div','site-pair'):body;
        const node=btn(box,related?'related':'','',click,active);
        node.dataset.key='lane'+n+(index?':'+index:'');
        node.title=name+' · '+detail;
        node.append(make('strong','',name),make('span','',detail));
        if(shared){
          const reverseSite=btn(box,'owners',row.owners.size+' 个功能',()=>{
            focus=null;reverse=true;site=site===row.owners?null:row.owners;
            pages[0]=0;draw(site?'owners':'file');
          },site===row.owners);
          if(site===row.owners)reverseSite.dataset.key='owners';
          reverseSite.setAttribute('aria-label','反查第 '+row.item.focus+' 行关联的 '+row.owners.size+' 个功能');
          body.append(box);
        }
      });
      map.append(head,body);
    }
    lane(0,'功能','functions',entry=>[entry.name,entry.detail,()=>{
      focus=entry;reverse=false;site=null;pages[0]=Math.floor(entry.f/size);pages[2]=0;
      if(!entry.files.has(file))file=entry.files.values().next().value;
      draw('feature');
    },focus===entry,file.owners.has(entry)]);
    lane(1,'文件','files',v=>[v.name,v.owners.size+' 个功能 · '+v.sites.size+' 处位置',()=>{
      file=v;focus=null;reverse=true;site=null;pages[0]=pages[2]=0;draw('file');
    },file===v,!!focus]);
    lane(2,'位置','sites',({item,owner})=>[item.label,'L'+item.focus+' · 打开代码 ↗',()=>open(item,owner.f)]);
    const a=links(front,center,(entry,v)=>v.owners.has(entry)&&(file===v||focus===entry?'on':'dim'));
    const b=links(center,back,v=>v===file&&'on');
    a.style.gridArea='2 / 2';b.style.gridArea='2 / 4';b.classList.add('to-sites');
    map.append(a,b);
    if(refocus){
      const selector=refocus==='file'||refocus==='feature'?'.'+(refocus==='file'?'files':'functions')+' button[aria-pressed=true]':'[data-key="'+refocus+'"]';
      panel.querySelector(selector)?.focus({preventScroll:true});
    }
  }
  draw();
}
