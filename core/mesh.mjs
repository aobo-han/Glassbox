// Compare causality, not process-local IDs or arrival order across IPC streams.
export function signature(steps){
  const seen=steps.filter(s=>s.values?.服务&&s.kind!=='snapshot');
  const incoming=seen.filter(s=>s.kind==='receive');
  const edges=seen.filter(s=>s.kind==='route'&&s.values.目标服务);
  const nodes=new Map(incoming.map(s=>[s.values.跨度,s.values]));
  const roots=incoming.filter(s=>!nodes.has(s.values.父跨度));
  if(roots.length!==1||nodes.size!==incoming.length||edges.length!==nodes.size-1)return;
  const trace=roots[0].values.追踪ID;
  const parts=[];
  if(!trace)return;
  for(const s of seen){
    const v=s.values;
    if(v.消息ID){
      const pub=seen.find(e=>e.kind==='publish'&&e.values.消息ID===v.消息ID);
      if(!pub||v.追踪ID!==trace||!nodes.has(pub.values.跨度)||
        s.kind!=='publish'&&v.父跨度!==pub.values.跨度)return;
      parts.push(['event',s.kind,v.服务,v.主题,s.file,s.line]);
      continue;
    }
    if(v.追踪ID!==trace||nodes.get(v.跨度)?.服务!==v.服务)return;
    if(s.kind==='receive'){
      const parent=nodes.get(v.父跨度);
      if(parent&&!edges.some(e=>e.values.跨度===v.父跨度&&e.values.下游跨度===v.跨度&&e.values.目标服务===v.服务))return;
      parts.push(['in',parent?.服务,v.服务,v.方法,s.file,s.line]);
    }
    if(v.目标服务&&s.kind==='route'){
      const reply=seen.find(e=>e.kind==='response'&&e.values.跨度===v.跨度&&e.values.目标服务===v.目标服务&&e.values.下游跨度===v.下游跨度);
      if(!reply)return;
      parts.push(['out',v.服务,v.目标服务,reply.values.状态,s.file,s.line]);
    }
    if(s.place==='数据库')parts.push(['db',v.服务,v.表,v.操作,s.file,s.line]);
  }
  return JSON.stringify(parts.sort());
}
