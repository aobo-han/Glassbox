// Only coverage hints cross sessions. Requests, identities, control labels and
// source text stay out of the ledger. A new version starts with a clean slate.
const key='glassbox:goals:v1';
const safe=id=>typeof id==='string'&&/^[\w:/.-]{1,100}$/.test(id);
function read(){
  try{
    const rows=JSON.parse(localStorage.getItem(key)||'[]');
    return Array.isArray(rows)?rows.filter(r=>typeof r?.version==='string'&&Array.isArray(r.open)&&
      Array.isArray(r.verified)&&Number.isSafeInteger(r.rounds)).slice(0,24):[];
  }catch{return []}
}
export function coverage(version){
  const old=read().find(r=>r.version===version);
  const previous=new Set(old?.open.filter(safe)||[]);
  const known=new Set(old?.verified.filter(safe)||[]);
  function commit(goals){
    const done=goals.filter(g=>g.status==='done').map(g=>g.id).filter(safe);
    const newly=done.filter(id=>!known.has(id));
    const open=new Set([...previous,...goals.filter(g=>g.status!=='done').map(g=>g.id).filter(safe)]);
    for(const id of done)open.delete(id);
    const row={version,rounds:(old?.rounds||0)+1,open:[...open].slice(0,80),verified:[...new Set([...done,...known])].slice(0,80)};
    if(goals.length)try{
      localStorage.setItem(key,JSON.stringify([row,...read().filter(r=>r.version!==version)].slice(0,24)));
    }catch{return}
    return {rounds:row.rounds,newly:newly.length,remaining:open.size,resolved:done.filter(id=>previous.has(id)).length};
  }
  return {previous,commit};
}
