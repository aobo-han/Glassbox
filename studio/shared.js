import {ico} from '../glassbox/icons.js';
const paths={
 map:'M9 7h6v5H9zM4 17h5v4H4zm11 0h5v4h-5zM12 12v2.5H6.5V17m5.5-2.5h5.5V17M12 7V3',
 flask:'M9 3h6M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 13h8',
 folder:'M3 18V5q0-1 1-1h6l2 3h8q1 0 1 1v2M3 19h16l3-9H6z',
 save:'M5 21V5q0-2 2-2h10q2 0 2 2v16l-7-5z',
 activity:'M2 12h5l3-8 4 16 3-8h5',
 inspect:'M3 9V5q0-2 2-2h4m6 0h4q2 0 2 2v4m0 6v4q0 2-2 2h-4m-6 0H5q-2 0-2-2v-4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
 spark:'M11 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9ZM19 2v5m-2.5-2.5h5',
 upArrow:'M12 20V4M5 11l7-7 7 7',
 book:'M12 6Q6 2 2 5v14q4-3 10 1 6-4 10-1V5q-4-3-10 1v14',
 game:'M7 6q-3 0-4 6l-1 5q0 5 6-1h8q6 6 6 1l-1-5q-1-6-4-6z M6 11h4M8 9v4M16 12h.1M18 10h.1',
 download:'M4 17v3h16v-3M12 3v12m-5-5 5 5 5-5',
 trash:'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
 dots:'M5 12h.1M12 12h.1M19 12h.1',
 file:'M6 3h8l5 5v13H6ZM14 3v6h5M9 13h7m-7 4h4'
};
export const $=id=>document.getElementById(id);
export const icon=(id,size=17)=>Object.hasOwn(paths,id)?
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`:ico(id,size);
export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const show=v=>v==null?'未知':typeof v==='boolean'?v?'是':'否':typeof v==='object'?JSON.stringify(v):String(v)||'（空）';
export async function api(url,data,signal){
  const res=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal}:{signal});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||'未能读取记录。');
  return result;
}
let timeout;
export function toast(text){
  $('toast').textContent=text;
  $('toast').hidden=false;
  clearTimeout(timeout);
  timeout=setTimeout(()=>$('toast').hidden=true,4600);
}
export function modal(title,html,style=''){
  $('modalTitle').textContent=title;$('content').innerHTML=html;
  $('modal').className=style;
  if(!$('modal').open)$('modal').showModal();
  $('content').scrollTop=0;
}
export const close=()=>$('modal').close();
