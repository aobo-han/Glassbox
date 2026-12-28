// Shared by browser and offline checks: the same bounded evidence enters the
// UI and the inquiry engine. A capture is local evidence, not a trusted program.
const format='glassbox-project@1';
const ensure=(ok,message)=>{if(!ok)throw Error(message)};
const str=(s,n=260)=>typeof s==='string'?s.slice(0,n):'';
const primitive=v=>typeof v==='string'?v.slice(0,500):typeof v==='number'||typeof v==='boolean'||v===null?v:JSON.stringify(v)?.slice(0,200);
const safeFile=f=>typeof f==='string'&&f.length<=280&&!/^(?:[./\\]|[A-Za-z]:)|[\\\x00-\x1f]|\.\.\//.test(f);
const uuid=()=>crypto.randomUUID();
function trim(rows){
  // Keep the first and last visits to each location; leave the original event
  // number on every row. Never turn several invocations into a fake single hit.
  if(rows.length<=96)return rows;
  const first=new Map(),last=new Map();
  for(const s of rows){
    const key=JSON.stringify([s.file,s.line,s.kind,s.title]);
    if(!first.has(key))first.set(key,s);
    last.set(key,s);
  }
  const anchors=new Set([rows[0],rows.at(-1)]);
  for(const s of rows)if(s.values?.路由处理&&anchors.size<22)anchors.add(s);
  for(const s of rows)if(s.place==='服务器'&&s.kind==='handler'&&anchors.size<24)anchors.add(s);
  for(const s of rows)if(['request','response','dom','snapshot','receive','route','write','query','fault'].includes(s.kind)&&anchors.size<100)anchors.add(s);
  for(const s of rows)if(s.place==='数据库'&&anchors.size<112)anchors.add(s);
  for(const s of [...first.values(),...last.values()].filter(s=>!['render','read','result','call'].includes(s.kind)))if(anchors.size<126)anchors.add(s);
  for(const s of [...first.values(),...last.values()])if(anchors.size<128)anchors.add(s);
  return rows.filter(s=>anchors.has(s));
}
export function trace(raw,sources){
  ensure(Array.isArray(raw)&&raw.length>0&&raw.length<=8000,'记录须包含 1–8,000 个步骤。');
  const lines=new Map();
  const rows=raw.map((s,i)=>{
    ensure(Object.hasOwn(sources,s.file)&&Number.isSafeInteger(s.line)&&s.line>=1,'存在无法对应源文件的步骤。');
    if(!lines.has(s.file))lines.set(s.file,sources[s.file].split('\n'));
    ensure(lines.get(s.file)[s.line-1]?.trim(),'找不到源码 '+s.file+':'+s.line);
    const values=Object.fromEntries(Object.entries(s.values||{}).slice(0,18).map(([k,v])=>[k.slice(0,64),primitive(v)]));
    const place=['浏览器','服务器','数据库'].includes(s.place)?s.place:undefined;
    return {file:s.file,line:s.line,title:str(s.title,125),kind:str(s.kind,42),detail:str(s.detail,600),values,place,ordinal:i+1};
  });
  return trim(rows);
}
function trial(t,sources){
  const baseline=trace(t.baseline,sources),steps=trace(t.steps,sources);
  return {label:str(t.label),metric:str(t.metric),before:primitive(t.before),after:primitive(t.after),detail:str(t.detail,1000),
    faithful:t.faithful===true,baseline,steps,recorded:true,
    rows:(t.rows||[]).slice(0,24).map(r=>({name:str(r.name),before:primitive(r.before),after:primitive(r.after)}))};
}
const urlImage=s=>typeof s==='string'&&s.length<=1800000&&/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(s)?s:'';
export async function normalize(data,example){
  ensure(data?.format===format&&str(data.name)&&str(data.revision),'请选择由 Glassbox 生成的 .glassbox.json 文件。');
  const files=Object.entries(data.sources||{});
  ensure(files.length>0&&files.length<=200&&files.every(([k,v])=>safeFile(k)&&typeof v==='string')&&
    files.reduce((sum,[k,v])=>sum+v.length,0)<2000000,'源码包不完整或超出限制。');
  const sources=Object.fromEntries(files),entry=data.entry||files[0][0];
  ensure(Object.hasOwn(sources,entry),'缺少入口文件 '+entry);
  const origin=str(data.origin,512),revision=str(data.revision,120);
  const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');
  const id='pack-'+(await hash(origin+'\n'+entry+'\n'+data.name)).slice(0,22);
  const version=await hash(JSON.stringify([revision,sources,data.js,data.css,data.html,data.runs]));
  const dependencies=(data.dependencies||[]).filter(e=>Object.hasOwn(sources,e.from)&&Object.hasOwn(sources,e.to)&&Number.isSafeInteger(e.line))
    .slice(0,1500).map(({from,to,line})=>({from,to,line}));
  const compiled=typeof data.js==='string'&&data.js.length>0;
  const project={id,name:str(data.name,60),origin,revision,entry,version,sources,dependencies,framework:str(data.framework,90),example,
    license:str(data.license,200),licenseText:str(data.licenseText,300000),format,
    app:compiled?{js:data.js,html:str(data.html,150000),css:str(data.css,2000000),settle:Math.min(2600,Math.max(180,Number(data.settle)||400))}:null};
  ensure(Array.isArray(data.runs)&&data.runs.length<=40&&(compiled||data.runs.length),'这个工程没有可查看的记录。');
  const runs=data.runs.map((r,k)=>{
    const trials=(r.trials||[]).slice(0,8).map(t=>trial(t,sources));
    const steps=trace(r.steps,sources);
    return {id:uuid(),title:str(r.title,140),recorded:true,index:k,steps,total:r.steps.length,image:urlImage(r.image),trials,
      events:steps.length<r.steps.length?r.steps:undefined,
      projectId:id,version,chat:[],results:[],options:trials.map(({label,metric,before},i)=>({id:'capture-'+i,label,metric,before}))};
  });
  return {project,runs};
}
