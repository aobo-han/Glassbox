// Stable identifiers for local source snapshots and directory entries.
export function digest(value){
  const s=JSON.stringify(value);
  let a=5381,b=0x811c9dc5;
  for(let i=0;i<s.length;i++){
    const c=s.charCodeAt(i);
    a=Math.imul(a,33)^c;b=Math.imul(b^c,16777619);
  }
  return [a,b].map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');
}
