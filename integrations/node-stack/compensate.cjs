// A replay-only compensation candidate. Match two application-declared
// commands in the same calling module, with the same resource prefix. Never
// supply a route, a quantity or a credential from a browser experiment plan.
module.exports=({als,step,sources,location,peerFor})=>{
  const wrapped=new WeakSet();
  function install(axios){
    if(!axios||wrapped.has(axios)||typeof axios.post!=='function')return;
    wrapped.add(axios);
    const post=axios.post;
    axios.post=function(url,body,options){
      const tx=als.getStore()?.atomic;
      if(!tx||tx.compensating||typeof url!=='string'||!body||Object.keys(body).length!==1||
        !Number.isSafeInteger(Number(body.quantity))||Number(body.quantity)<=0)
        return post.apply(this,arguments);
      const loc=location(),src=[...sources.values()].find(s=>s.file===loc?.file);
      let u;try{u=new URL(url)}catch{return post.apply(this,arguments)}
      const match=u.pathname.match(/\/(reduce|reserve|decrement)-([a-z-]{2,32})$/);
      if(!match||!src||u.search||!peerFor(u.hostname,u.port||80))return post.apply(this,arguments);
      const reverse={reduce:'restore',reserve:'release',decrement:'increment'}[match[1]]+'-'+match[2];
      const template=line=>line.match(/\.post\(\s*`([^`]+)`/)?.[1]?.replace(/\$\{[^}]+\}/g,':ref');
      const lines=src.text.split('\n'),declared=template(lines.slice(loc.line-1,loc.line+1).join(' '));
      if(!declared?.endsWith(match[0]))return post.apply(this,arguments);
      const wanted=declared.slice(0,-match[0].length)+'/'+reverse;
      const index=lines.findIndex((line,i)=>line.includes('.post(')&&template(line+' '+(lines[i+1]||''))===wanted);
      if(index<0)return post.apply(this,arguments);
      const endpoint=new URL(url);
      endpoint.pathname=endpoint.pathname.slice(0,-match[0].length)+'/'+reverse;
      const undoLoc={file:src.file,line:index+1};
      return post.apply(this,arguments).then(response=>{
        if(response.status>=200&&response.status<300){
          tx.undo??=[];
          tx.undo.push({loc:undoLoc,run:()=>post.call(this,endpoint.href,{quantity:body.quantity},{...options,timeout:4000,maxRedirects:0})});
        }
        return response;
      });
    };
  }

  async function restore(ctx){
    const tx=ctx.atomic;
    if(!tx?.undo?.length||tx.compensating)return;
    tx.compensating=true;
    for(const entry of tx.undo.reverse()){
      await als.run({...ctx,handler:entry.loc},async()=>{
        const {status}=await entry.run();
        step(entry.loc,'compensate','副本调用补偿操作','重放原模块声明的反向操作；需独立核对数量。',{状态:status});
      });
    }
  }
  return {install,restore};
};
