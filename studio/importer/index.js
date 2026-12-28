import {compile,digest} from './project.js';
import {bootstrap} from './runtime.js';
import {alternatives,hold,fieldFactor,returnFactor,attachFactor,conditionalResult} from './conditions.js';
export {compile} from './project.js';
export {fromFiles} from './project.js';
export {demo} from './demo.js';

const host=new URL('./host.html',import.meta.url);
function instance(container,input,receive,fail,onPickInvalid){
  const frame=document.createElement('iframe');
  frame.title='作品的独立副本';
  frame.setAttribute('sandbox','allow-scripts');
  frame.setAttribute('referrerpolicy','no-referrer');
  frame.style.cssText='display:block;width:100%;height:100%;border:0;background:#fff';
  const {port1,port2}=new MessageChannel();
  let closed=false,ok=false,error;
  let epoch=0,committed=false,sequence=0,pending;
  function cancelPick(message){
    if(!pending)return;
    clearTimeout(pending.timer);
    pending.reject(Error(message));pending=null;
  }
  const surface=()=>!closed&&committed&&frame.isConnected?frame:null;
  function pick(x,y){
    if(!surface()||!frame.clientWidth||!frame.clientHeight)throw Error('请在最新一次操作结束后重新点选。');
    if(![x,y].every(n=>Number.isFinite(n)&&n>=0&&n<1))throw Error('点选位置不在作品内。');
    cancelPick('已有新的点选。');
    const request=++sequence;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>cancelPick('作品没有回应这次点选。'),1800);
      pending={request,timer,resolve,reject};
      port1.postMessage({type:'pick',request,epoch,x,y});
    });
  }
  const timeout=setTimeout(()=>stop('载入或重放超时。请缩短操作路径并检查异步任务。'),input.actions?16000:5500);
  const ready=new Promise((resolve,reject)=>{
    error=reject;
    port1.onmessage=({data})=>{
      if(closed)return;
      if(data.type==='error')return stop(data.message);
      if(data.type==='begin'||data.type==='drift'){
        const drift=data.type==='drift';
        if(drift?data.epoch!==epoch:data.epoch<=epoch)return;
        const wasCommitted=committed;
        epoch=data.epoch;committed=false;
        const message=drift?'现场已变化，请重新操作后点选。':undefined;
        cancelPick(message||'作品已变化，请重新点选。');
        if(wasCommitted)onPickInvalid?.(message);
        return;
      }
      if(data.type==='picked'){
        if(!pending||pending.request!==data.request)return;
        if(!surface()||data.error||data.epoch!==epoch)return cancelPick('当前现场无法点选，请重新操作。');
        clearTimeout(pending.timer);
        pending.resolve({indices:data.indices,ancestor:data.ancestor});pending=null;
        return;
      }
      if(data.type==='notice')return fail(data.message);
      if(data.type!=='run'||data.epoch!==epoch)return;
      clearTimeout(timeout);
      committed=!input.actions&&!data.run.over;
      ok=true;
      receive(data.run);resolve(data.run);
    };
  });
  // Event-driven users can consume onError instead of awaiting ready.
  ready.catch(()=>{});
  function destroy(){
    if(closed)return;
    closed=true;clearTimeout(timeout);
    cancelPick('作品已关闭。');
    port1.close();port2.close();frame.remove();
    if(!ok)error(Error('副本已关闭'));
  }
  function stop(msg){
    if(closed)return;
    const e=Error(msg);
    error(e);destroy();fail(msg,true);
  }
  frame.addEventListener('load',()=>{
    if(closed)return;
    try{
      frame.contentWindow.postMessage({type:'glassbox-boot',bootstrap:String(bootstrap),input},'*',[port2]);
    }catch{stop('无法启动隔离副本。')}
  },{once:true});
  frame.addEventListener('error',()=>stop('无法载入隔离副本。'),{once:true});
  frame.src=host;
  container.append(frame);
  return {destroy,ready,pick,surface,mark:index=>{if(!closed)port1.postMessage({type:'focus',index,epoch})}};
}

function canonical(steps){
  return steps.map(({elapsedMs,...step})=>step);
}
function fingerprint({steps,storage,visible,tape}){
  return digest([canonical(steps),storage,visible,tape]);
}
function preview(visible){
  return visible.length>68?visible.slice(0,54)+'… #'+digest(visible).slice(0,8):visible||'无可见文字';
}
function optionsFor(raw){
  const {tape,writes,requests,controls,over,storage,visible,cut}=raw;
  const options=[];
  if(over)return options;
  if(tape.length)for(const {id,key,file,line} of writes.slice(0,8))options.push({
    file,line,
    id:'write-'+id,label:'只跳过第 '+(id+1)+' 次写入「'+key+'」',
    metric:'本次操作结束时「'+key+'」的存储值',before:display(storage,key)
  });
  if(!cut){
    const add=(id,label,{file,line})=>options.push({id,label,file,line,metric:'本次操作后的页面文字',before:preview(visible)});
    for(const r of requests.slice(0,4))add('response-'+r.id,'第 '+(r.id+1)+' 次取 '+r.resource+'：'+r.change,r);
    for(const c of controls){
      const peers=controls.filter(other=>other.name===c.name);
      const suffix=peers.length>1?' · 第 '+(peers.indexOf(c)+1)+' 个控件（'+c.file+':'+c.line+'）':'';
      add('field-'+c.id,'只把「'+c.name+'」改为'+
        (typeof c.next==='boolean'?c.next?'选中':'不选':c.next===''?'空值':'「'+c.next+'」')+suffix,c);
    }
  }
  return options;
}
const compareText=text=>text.replace(/\s+/g,' ').trim();
function makeRun(raw,initial,version){
  const {steps,tape,title,writes,over,durationMs,viewport}=raw;
  const options=optionsFor(raw);
  // Match a replay against the exact original, including whitespace.
  const marks=Object.fromEntries(Object.entries(raw.marks).map(([i,m])=>[i,digest(m)]));
  // Compare only template nodes across actions. Use the same full short
  // text as the experiment, not a truncated step preview or the replay hash.
  const places=Object.fromEntries(Object.entries(raw.marks).filter(([,m])=>m.slot.at!=null)
    .map(([i,m])=>[i,{at:m.slot.at,text:compareText(m.text)}]));
  return {
    id:crypto.randomUUID(),title,steps,options,version,durationMs,
    replay:{format:2,equalText:true,initial,tape,writes,trace:fingerprint(raw),over,viewport,marks,places,
      selections:raw.selections,reads:over?[]:raw.reads},
    limitation:over?'记录达到上限，请刷新副本后重新操作。':
      options.length?'':'本次没有可独立修改的输入、响应或存储写入。'
  };
}

// Introduce a new question only when the user picks this particular result.
function aim(run,index){
  if(!run?.replay?.marks?.[index])throw Error('这一步没有可核对的文字。');
  const label='第 '+(index+1)+' 步的文字';
  const conditions=run.options.filter(o=>o.target==null);
  const reads=readChoices(run.replay.reads,index);
  for(const o of reads)if(!run.options.some(a=>a.id===o.id))run.options.push(o);
  for(const o of conditions){
    const add=(when,metric)=>{
      const id=o.id+':'+when+':'+index;
      if(!run.options.some(a=>a.id===id))run.options.push({id,label:o.label,metric:metric+' · '+label,
        target:index,when,condition:o.id,file:o.file,line:o.line});
    };
    add('now','当场');
    if(o.id.startsWith('write-')){
      add('reopen','重开后');
      const offered=new Set();
      for(const pick of (run.replay.selections||[]).slice().reverse()){
        if(run.replay.tape[pick.index].group===run.replay.tape.at(-1).group)continue;
        const key=JSON.stringify([pick.at,pick.value,pick.label]);
        if(offered.has(key))continue;
        offered.add(key);
        add('select'+pick.index,'重开再选「'+pick.name+'：'+pick.label+'」后');
      }
    }
  }
  if(!conditions.length||run.steps[index].values.文字改变===false&&reads.length)return reads[0].id;
  return conditions[0].id+':now:'+index;
}

function readChoices(reads=[],target){
  return reads.filter(r=>r.id<target).map(r=>({
    id:'read-'+r.id+':now:'+target,condition:'read-'+r.id,read:r.value,target,when:'now',
    label:'只换第 '+(r.id+1)+' 步读到的「'+r.key+'」',metric:'当场 · 第 '+(target+1)+' 步的文字',
    file:r.file,line:r.line,column:r.column
  }));
}

// Match a calculation only when that site occurs once on EACH side of
// the interval. Timing alone does not establish a data dependency.
function boundRows(base,variant,start,target){
  const right=variant.reading?.index;
  if(!Number.isInteger(right)||right<0||base.bounds.length>=32||variant.bounds.length>=32)return [];
  const between=(copy,end)=>copy.bounds.filter(c=>c.index>start&&c.index<=end);
  const a=between(base,target),b=between(variant,right);
  const show=c=>c.args.join(' 和 ')+' → '+c.result;
  const rows=[];
  for(const c of a){
    const same=s=>s.file===c.file&&s.line===c.line&&s.column===c.column&&s.op===c.op;
    if(a.filter(same).length!==1||b.filter(same).length!==1)continue;
    const other=b.find(same),site={file:c.file,line:c.line};
    const row={name:c.op==='min'?'取较小值':'取较大值',before:show(c),after:show(other),left:site,right:site};
    // A changed input need not change this return. Do not offer a no-op.
    if(c.result!==other.result&&![...c.args,...other.args].some(x=>Object.is(x,-0))){
      row.restore={...other,ordinal:variant.bounds.indexOf(other),value:c.result};
      // A value written earlier cannot be a downstream outcome. Offer
      // final storage only for keys actually written after this return.
      const keys=variant.steps.slice(other.index).filter(s=>s.kind==='write').map(s=>s.values.键名);
      row.saved=[...new Set(keys)].slice(0,8).map(key=>({key,value:display(variant.storage,key)}));
    }
    rows.push(row);
  }
  return rows.sort((x,y)=>Number(x.before===x.after)-Number(y.before===y.after)).slice(0,4);
}

function restoreCalculation(run,source,row){
  const read=run.options.find(o=>o.id===source?.optionId);
  const restore=row?.restore;
  if(!restore||read?.read==null||!source.faithful||!source.pair||!source.rows.includes(row))
    throw Error('没有可核对的两次计算。');
  const {file,line,column,value,result}=restore;
  const condition='calc-'+digest([read.id,source.readValue,restore,source.pair]);
  const id=condition+':now:'+read.target;
  if(run.options.some(o=>o.id===id))return id;
  const option={
    id,condition,target:read.target,when:'now',file,line,column,metric:read.metric,before:source.after,
    label:read.label+'为 '+source.readValue+' 后 · '+file+':'+line+':'+column+' '+row.name+'返回 '+result+' → '+value,
    calculation:{readId:read.id,readValue:source.readValue,restore,pair:source.pair,
      context:read.label.replace(/^只换/,'固定')+'为 '+source.readValue}
  };
  run.options.push(option);
  for(const {key,value} of row.saved||[])run.options.push({...option,
    id:condition+':storage:'+digest(key)+':'+read.target,when:'storage',before:value,
    metric:'本次操作结束时「'+key+'」的存储值',calculation:{...option.calculation,key}});
  return id;
}

// Compare the read-only intervention with the same intervention plus one
// forced return. The original run supplied the value, not this baseline.
function calculationResult(left,right,row,readSite,{readValue,key},unknown){
  const {ordinal,index,args,result,value}=row.restore;
  const prefix=copy=>digest([canonical(copy.steps.slice(0,index)),copy.bounds.slice(0,ordinal+1),copy.atReturn]);
  if(!right.skipped||right.over||right.restored?.ordinal!==ordinal||right.restored.index!==index||
     right.restored.value!==value||prefix(left)!==prefix(right))
    return unknown('两边在这次计算前已有不同，或没有准确替换这一次返回。');
  const before=compareText(left.reading.text);
  const after=right.reading?compareText(right.reading.text):null;
  const writer=copy=>copy.reading?.index>=index?copy.reading.writer:null;
  const status=copy=>!copy.reading?'无法对应':writer(copy)?'已记录到':'未定位到';
  const a=writer(left),b=writer(right);
  const rows=[
    {name:'指定读取返回',before:readValue,after:readValue,left:readSite,right:readSite},
    {name:row.name+'的两个输入',before:args.join(' 和 '),after:args.join(' 和 '),left:row.left,right:row.right},
    ...(left.atReturn!=null?[{name:'计算返回前的文字',before:compareText(left.atReturn),after:compareText(right.atReturn)}]:[]),
    {name:'交给后续代码的值',before:String(result),after:String(value),left:row.left,right:row.right},
    {name:'计算后对这处文字赋值',before:status(left),after:status(right),left:a,right:b},
    {name:'最终文字',before,after,left:a,right:b}
  ];
  let selected={before,after};
  if(key!=null){
    const last=copy=>copy.steps.findLast(s=>s.kind==='write'&&s.values.键名===key);
    const site=copy=>{const s=last(copy);return s?{file:s.file,line:s.line}:null};
    selected={before:display(left.storage,key),after:display(right.storage,key)};
    rows.push({name:'结束时存储「'+key+'」',...selected,left:site(left),right:site(right)});
  }
  const detail='两边都读到 '+readValue+'，这次计算本会得到 '+result+'。只在右边强制返回 '+value+
    '，后续照常执行。'+(after==null?'未认回所选文字。':'')+
    (key!=null?'判定只看操作结束时的存储值。':'判定只看所选文字。')+'强制返回可能触发平时走不到的分支，不能据此确定唯一原因。';
  return {faithful:selected.after!=null,...selected,rows,detail,baseline:left.steps,steps:right.steps};
}

function textResult(result,option,mark,variant,opened,reopened){
  const rows=opened?[]:result.rows;
  const readings=(phase,name,left,right)=>{
    const read=page=>{
      const first=page?.steps.find(s=>s.kind==='read');
      if(first)return {text:'「'+first.values.键名+'」：'+first.values.读到,site:{file:first.file,line:first.line}};
      return {text:page?'未观察到':'未知'};
    };
    const a=read(left),b=read(right);
    // Send reads to inquiry as structured steps (where sensitive keys can
    // be filtered), never as preformatted values from unrelated keys.
    rows.push({phase,name,before:a.text,after:b.text,left:a.site,right:b.site,storageRead:true});
  };
  const stage=(phase,name,left,right)=>{
    const value=r=>r?compareText(r.text):null;
    const before=value(left),after=value(right);
    rows.push({phase,name,before,after,left:left?.writer,right:right?.writer});
    return {before,after};
  };
  const writer=result.baseline[option.target];
  const now=stage('当场','当场的文字',{...mark,writer:{file:writer.file,line:writer.line}},variant.reading);
  let selected=now;
  if(opened){
    rows.push({name:'操作结束时的存储值',before:result.before,after:result.after});
    readings('重开后','重开时首个读取的键',opened,reopened);
    const later=stage('重开后','重开后的文字',opened.reading,reopened.reading);
    if(option.when==='reopen')selected=later;
    if(option.when.startsWith('select')){
      const a=opened.followup,b=reopened.followup;
      readings('重开再选后','再选时首个读取的键',a,b);
      selected=stage('重开再选后','再选后的文字',a?.reading,b?.reading);
      if(a&&b){
        result.followup={baseline:a.steps,variant:b.steps};
        result.detail+='两边重开后都再次选择了同一项。';
      }else result.detail+='重开时未能在两边确认同一下拉框和可切换的选项。';
    }
  }
  const faithful=selected.before!=null&&selected.after!=null;
  const match=mark.slot.at!=null?'按原网页中的同一元素核对':'按唯一的文字赋值位置和相同的元素位置核对';
  const gap=rows.some(r=>r.before==null||r.after==null)?'无法对应的元素标为未知，不能当作空文字。':'';
  return {...result,...selected,rows,faithful,
    detail:result.detail+match+'，合并空白。只判断这处文字，不能据此认定两边显示的是同一条数据。'+gap};
}
function display(snapshot,key){
  if(!Object.hasOwn(snapshot,key))return '未保存';
  const value=snapshot[key];
  return value.length>48?value.slice(0,38)+'… #'+digest(value).slice(0,8):'「'+value+'」';
}

export function mount(container,project,{onRun=()=>{},onError=()=>{},onPickInvalid}={}){
  const compiled=compile(project);
  if(Object.isExtensible(project))project.dependencies=compiled.dependencies;
  const version=project.version;
  const probes=new Set();
  let active,fields={},disposed=false,latest,alert;
  function reload(){
    if(disposed)throw Error('作品已关闭。');
    alert?.remove();
    active?.destroy();
    const initial=fields;
    active=instance(container,{...compiled,initial,equalText:true},run=>{
      fields=run.storage;
      const record=makeRun(run,initial,version);
      latest=record;
      onRun(record);
      if(record.replay.over)onError(record.limitation);
    },(message,fatal)=>{
      if(fatal){
        alert=document.createElement('p');
        alert.setAttribute('role','alert');
        alert.style.cssText='max-width:460px;margin:30px auto;padding:20px;line-height:1.75;overflow-wrap:anywhere';
        alert.textContent='无法继续运行这个网页。'+message;
        container.append(alert);
      }
      onError(message);
    },onPickInvalid);
    return active.ready;
  }
  async function probe(args,viewport){
    if(disposed)throw Error('作品已关闭。');
    const bin=document.createElement('div');
    const rect=container.getBoundingClientRect();
    const width=viewport?.[0]||rect.width,height=viewport?.[1]||rect.height;
    bin.style.cssText='position:fixed;visibility:hidden;pointer-events:none;top:0;left:-10000px;width:'+width+'px;height:'+height+'px';
    document.body.append(bin);
    const clone=instance(bin,{...compiled,...args},()=>{},()=>{});
    probes.add(clone);
    try{return await clone.ready}
    finally{clone.destroy();bin.remove();probes.delete(clone)}
  }
  async function experiment(run,optionId,expected,readValue){
    if(run.version!==version)throw Error('项目版本变化，请在当前版本重新记录。');
    const {initial,tape,writes,trace,over,viewport,format}=run.replay||{};
    if(over||!Array.isArray(tape)||tape.length>128)throw Error('缺少可重放的操作。');
    const question=run.options.find(o=>o.id===optionId);
    const candidate=question?.under?run.options.find(o=>o.id===question.under.fixedId):question;
    const calc=candidate?.calculation;
    const selected=calc?run.options.find(o=>o.id===calc.readId):candidate;
    const numbers=selected?.read!=null;
    if(calc)readValue=calc.readValue;
    const replay={initial,equalText:run.replay.equalText===true,numbers,
      actions:format===2?tape:tape.map((path,i)=>({type:'click',path,group:i+1,fired:0}))};
    const unknown=detail=>({faithful:false,before:'未知',after:'未知',detail,...(numbers&&!calc?{readValue}:{})});
    if(question?.under&&(!candidate||candidate.under||candidate.target!==question.target||candidate.when!=='now'))
      return unknown('没有找到要保持的那项条件。');
    if(calc&&(!numbers||candidate.target!==selected.target))return unknown('缺少对应的读取条件。');
    const base=await probe(replay,viewport);
    const legacySteps=base.steps.map(({file,line,kind,title,detail,values})=>({file,line,kind,title,detail,values}));
    const actual=format===2?fingerprint(base):digest([legacySteps,base.storage,base.visible.slice(0,300),tape]);
    const choice=numbers?readChoices(base.reads,selected.target).find(o=>o.id===selected.id&&o.read===selected.read&&
      o.file===selected.file&&o.line===selected.line&&o.column===selected.column&&o.label===selected.label):
      optionsFor(base).find(o=>o.id===(selected?.condition??optionId));
    if(!choice||actual!==trace||digest(base.writes)!==digest(writes)||digest(canonical(run.steps))!==
      digest(format===2?canonical(base.steps):legacySteps)){
      return unknown('基准副本未复现原来的步骤、存储或页面内容，不能验证这项预测。');
    }
    const target=selected?.target;
    const mark=base.marks[target];
    if(target!=null&&(!mark||digest(mark)!==run.replay.marks?.[target]))
      return unknown('基准副本没有认回你点选的元素和原来的文字。');
    const slot=mark?.slot;
    const [kind,n]=(choice.condition||choice.id).split('-');
    const data=numbers?base.reads.find(r=>r.id===Number(n)):
      ({write:base.writes,field:base.controls,response:base.requests})[kind]?.[Number(n)];
    if(!data)throw Error('此操作没有可用的实验。');
    const intervention={...data,kind,group:replay.actions.at(-1)?.group??0};
    if(numbers){
      if(!Number.isSafeInteger(Number(readValue))||String(Number(readValue))!==readValue||readValue===data.value)
        throw Error('请填写一个不同于原值的整数。');
      intervention.next=readValue;
    }
    const modified={...replay,intervention,slot,watchReturn:calc?.restore.ordinal};
    let variant;
    try{variant=await probe(modified,viewport)}
    catch(e){
      if(kind==='field'&&e.message.startsWith('无法验证输入：'))return unknown(e.message);
      throw e;
    }
    const at=variant.steps.findIndex(s=>s.kind==='skip');
    if(!variant.skipped||at<0||variant.over||
       digest(canonical(base.steps.slice(0,at)))!==digest(canonical(variant.steps.slice(0,at))))
      return unknown('两份副本在目标条件改变前已经不同，不能判断。');
    const steps=variant.steps,baseline=base.steps;
    const single=(result,factor,copy,inputs)=>{
      const alone=attachFactor(result,factor,copy);
      if(!question?.under)return alone;
      if(!alone.faithful||!alone.factor)return unknown('固定的那次改动无法复验。');
      return conditionalResult({candidate:question,held:copy,alone,base,inputs,options:run.options,
        probe:args=>probe(args,viewport),unknown});
    };
    if(numbers){
      const site={file:data.file,line:data.line};
      const bounds=boundRows(base,variant,at,target);
      const pair=digest([base.bounds,variant.bounds,fingerprint(variant),variant.reading]);
      if(calc){
        const row=bounds.find(r=>r.restore&&digest(r.restore)===digest(calc.restore));
        if(!row||pair!==calc.pair||(calc.key!=null?!row.saved.some(s=>s.key===calc.key&&s.value===candidate.before):
            compareText(variant.reading.text)!==candidate.before))
          return unknown('未能重现之前的两次计算、读值或所选文字，不能据此替换返回值。');
        let changed;
        try{changed=await probe({...modified,restore:row.restore},viewport)}
        catch(e){return unknown('替换计算的副本没有完成。'+e.message)}
        const result=calculationResult(variant,changed,row,site,calc,unknown);
        return single(result,calc.key==null&&slot.at!=null?returnFactor(calc,target):null,
          changed,{...modified,restore:row.restore});
      }
      const rows=[{name:'第 '+(at+1)+' 步读取返回',before:data.value,after:readValue,left:site,right:site},...bounds];
      const detail='只让这次读取返回 '+readValue+'，不直接修改存储。'+
        (bounds.length?'表中列出副本从这次读取到写字之间的取值计算。先后发生不代表它们都参与了这处显示。':'');
      return {...textResult({steps,baseline,detail,rows},selected,mark,variant),readValue,pair};
    }
    if(mark&&kind!=='write'){
      const detail='在 '+data.file+':'+data.line+' '+choice.label+'。';
      const result=textResult({steps,baseline,detail,rows:[]},selected,mark,variant);
      return single(result,kind==='field'&&slot.at!=null?fieldFactor(base,data,target):null,variant,modified);
    }
    if(kind!=='write'){
      if(variant.cut)return unknown('页面文字超出可完整比较的长度。');
      const before=preview(base.visible),after=preview(variant.visible);
      const rows=[...new Set([...Object.keys(base.storage),...Object.keys(variant.storage)])]
        .filter(key=>base.storage[key]!==variant.storage[key]).slice(0,8)
        .map(key=>({name:'存储「'+key+'」',before:display(base.storage,key),after:display(variant.storage,key)}));
      const pos=[...base.visible].findIndex((c,i)=>c!==variant.visible[i]);
      if(before!==after&&(base.visible.length>68||variant.visible.length>68)){
        const slice=v=>v.slice(Math.max(0,(pos<0?base.visible.length:pos)-20),(pos<0?base.visible.length:pos)+24);
        rows.unshift({name:'最早文字差异附近',before:slice(base.visible),after:slice(variant.visible)});
      }
      return {faithful:true,before,after,steps,baseline,rows,
        detail:'基准重现原记录。改动副本在 '+data.file+':'+data.line+' '+choice.label+
          '。只比较正文文字（合并空白），不把表单控件本身的值当作正文。'};
    }
    let follow;
    if(selected?.when?.startsWith('select')){
      const again=base.selections.find(s=>selected.when==='select'+s.index);
      if(!again||!run.replay.selections?.some(s=>digest(s)===digest(again)))
        return unknown('无法复现原先的下拉选择。');
      follow={again,actions:[]};
    }
    const originalAfter=await probe({initial:base.storage,slot,...follow},viewport);
    const changedAfter=await probe({initial:variant.storage,slot,...follow},viewport);
    const key=data.key;
    const before=display(base.storage,key),after=display(variant.storage,key);
    const read=r=>r.steps.find(s=>s.kind==='read'&&s.values['键名']===key);
    const overwrote=r=>read(r)&&r.steps.slice(0,r.steps.indexOf(read(r)))
      .some(s=>s.kind==='write'&&s.values.键名===key);
    const evidence=overwrote(originalAfter)||overwrote(changedAfter)
      ?'重开时，'+[overwrote(originalAfter)&&'基准副本',overwrote(changedAfter)&&'改动副本'].filter(Boolean).join('和')+
        '在首次读取前已写入或移除这个键。读到的未必是上次留下的值。'
      :read(originalAfter)&&read(changedAfter)?'两个副本重开时都读取了这个键。'
      :'重开时未在两边都观察到读取这个键，不能断言网页使用了它。';
    const firstRead=r=>read(r)?.values['读到']??'未观察到';
    const excerpt=r=>r.visible.length>72?r.visible.slice(0,70)+'…':r.visible||'无可见文字';
    const result={faithful:true,before,after,
      rows:[
        {name:'重开后首次读取',before:firstRead(originalAfter),after:firstRead(changedAfter)},
        {name:'重开完成时的存储值',before:display(originalAfter.storage,key),after:display(changedAfter.storage,key)},
        {name:'重开后页面文字（节选）',before:excerpt(originalAfter),after:excerpt(changedAfter)}
      ],
      detail:'基准复现原操作。改动副本仅跳过 '+data.file+':'+data.line+' 的这一次写入。'+evidence,
      steps,baseline,reopened:{baseline:originalAfter.steps,variant:changedAfter.steps}};
    return mark?textResult(result,selected,mark,variant,originalAfter,changedAfter):result;
  }
  function destroy(){
    disposed=true;active?.destroy();alert?.remove();
    for(const p of probes)p.destroy();
  }
  reload();
  function seek(run,index){active?.mark(latest===run?index:-1)}
  const isLatest=run=>!!run&&run===latest&&run.version===version;
  function pickSurface(run){return isLatest(run)?active.surface():null}
  async function pick(run,x,y){
    if(!isLatest(run))throw Error('只能点选最新操作对应的现场。');
    const current=active;
    const hit=await current.pick(x,y);
    if(disposed||active!==current||run!==latest)throw Error('现场已变化，请重新点选。');
    const {indices,ancestor}=hit;
    if(!Array.isArray(indices)||typeof ancestor!=='boolean'||indices.length>run.steps.length||
       indices.some((i,k)=>!Number.isSafeInteger(i)||run.steps[i]?.kind!=='dom'||k>0&&i<=indices[k-1]))
      throw Error('未取得有效的页面变化位置。');
    return hit;
  }
  return {destroy,reload,experiment,seek,pick,pickSurface,aim,restoreCalculation,alternatives,hold,get ready(){return active.ready}};
}
