// A route response alone does not prove a write or persistence. Preserve the
// separate observations: SQL executed, committed view, later read, UI state.
export function timeline(){
  const boxes=new Map();
  const lines=[],sites=[],others=[],writes=new Map();
  let counter=0,pressed;
  return (choice,requests,actions,page,errors,checks=[])=>{
    const n=++counter;
    lines.push(n+'. '+(choice.input?choice.track?'填写「'+choice.label+'」':'填写字段':choice.label)+' · '+page);
    const ranked=requests.map(req=>{
      const {method,sites:trace}=req;
      const read=trace.filter(s=>s.op==='SELECT').map(s=>s.table);
      const back=trace.filter(s=>s.kind==='readback');
      const prior=writes.get(req.resource??req.key);
      const again=method==='GET'&&prior&&prior.n<n&&prior.tables.some(t=>read.includes(t));
      const score=method!=='GET'||back.length||req.status>=400?3:again?2:req.stateResponse?1:0;
      return {req,score,again,back,prior};
    }).sort((a,b)=>b.score-a.score);
    let otherCount=0;
    for(const [i,{req,score,again,back,prior}] of ranked.entries()){
      const {method,path,front,status,sites:trace,flags}=req;
      const id=method+' '+path;
      const main=score>0||ranked.length<=2||(!ranked[0].score&&!i);
      const handler=trace.filter(s=>s.kind==='route'||s.kind==='backend'&&/Service\./.test(s.label))
        .map(s=>s.label.split(' · ').at(-1)).slice(0,5).join(' → ');
      const sql=[...new Set(trace.filter(s=>s.kind==='sql').map(s=>[s.op,s.table].filter(Boolean).join(' ')+
        (s.upsert?'（重复键时更新）':'')))].join(' · ');
      const summary=[[id+' → '+status,req.body,req.auth,req.protection].filter(Boolean).join(' · '),handler,sql,
        ...back.map(s=>s.added===0&&s.removed===0&&s.updated===0?'独立回读 · '+s.table+'：'+s.after+' 行，内容无净变化':s.label),
        ...Object.entries(flags).map(([k,v])=>k+'='+v),
        ...req.submitted.map(label=>'请求中包含「'+label+'」输入值'),
        ...req.returned.map(label=>'响应中读到「'+label+'」输入值')];
      if(again&&choice.id===1&&status>=200&&status<300){
        summary.push('刷新后重新读取了第 '+prior.n+' 步写入的表');
        if(req.resource)summary.push('列表响应中找到第 '+prior.n+' 步返回的同一条记录（ID 一致）');
      }
      if(main){
        const callers=front.map(s=>s.label).filter(name=>name!=='页面调用');
        if(callers.length)lines.push('  '+callers.join(' → '));
        lines.push('  '+summary.filter(Boolean).join('\n  '));
      }else otherCount++;
      if(status>=200&&status<300&&back.length){
        const tables=back.filter(s=>s.before!==s.after||s.added||s.removed||s.updated).map(s=>s.table);
        if(tables.length)writes.set(req.resource??req.key,{tables,n});
      }
      const seen=new Set();
      for(const s of [...front,...trace]){
        const dest=main&&(s.kind!=='backend'||/Service\./.test(s.label))&&!seen.has(s.label)?sites:others;
        if(s.kind==='sql')seen.add(s.label);
        if(dest.length<480)dest.push({...s,step:n,method,path,reload:choice.id===1,resource:req.resource,
          label:n+' · '+id+' · '+(s.kind==='frontend'?'前端 · ':'')+s.label});
      }
    }
    if(otherCount)lines.push('  另有 '+otherCount+' 个请求，见其他执行位置。');
    for(const {label,same} of checks)lines.push('  刷新后「'+label+'」字段与输入值'+(same?'一致':'不一致')+'。');
    if(choice.box){
      const found=actions.filter(a=>a.box===choice.box);
      const key=page+'\n'+choice.box;
      if(choice.unique&&found.length===1){
        const {box,checked}=found[0];
        boxes.set(key,{page,box,checked});
        lines.push('  复选框「'+box+'」 · checked='+choice.checked+' → '+checked);
      }else{
        boxes.delete(key);
        lines.push('  操作后无法唯一匹配原复选框。');
      }
    }else if(choice.id===1){
      for(const saved of boxes.values()){
        if(saved.page!==page)continue;
        const found=actions.filter(a=>a.box===saved.box);
        if(found.length===1){
          const {box,checked}=found[0];
          lines.push('  刷新后复选框「'+box+'」'+(checked===saved.checked?'状态一致':'状态已改变')+' · checked='+checked);
        }else lines.push('  刷新后无法唯一匹配复选框「'+saved.box+'」。');
      }
    }
    if(choice.pressed!=null){
      const control=actions.find(a=>a.index===choice.index&&a.pressed!==null);
      if(control){
        pressed={page,label:control.label,value:control.pressed};
        lines.push('  按钮「'+choice.label+'」→「'+control.label+'」 · aria-pressed='+control.pressed);
      }
    }else if(choice.id===1&&pressed&&page===pressed.page){
      const found=actions.some(a=>a.label===pressed.label&&a.pressed===pressed.value);
      lines.push(found?'  刷新后仍显示「'+pressed.label+'」 · aria-pressed='+pressed.value:'  刷新后未找到原来的按钮状态。');
    }
    if(errors)lines.push('  页面出现 '+errors+' 个运行错误，记录可能不完整。');
    return {kind:'flow',text:lines.join('\n'),sites,others,threads:[]};
  };
}
