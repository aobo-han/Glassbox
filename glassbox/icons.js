const strokes={
  browser:'M2 5q0-2 2-2h16q2 0 2 2v14q0 2-2 2H4q-2 0-2-2zM2 9h20M6 6h.2M9 6h.2',
  host:'M4 3h16q2 0 2 2v4q0 1.5-2 1.5H4q-2 0-2-1.5V5q0-2 2-2zm0 10.5h16q2 0 2 1.5v4q0 2-2 2H4q-2 0-2-2v-4q0-1.5 2-1.5ZM6 7h1M6 17h1',
  database:'M3 6a9 3.5 0 1 1 18 0 9 3.5 0 1 1-18 0zm0 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  user:'M20 21v-2a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v2 M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0',
  lock:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2 M7 10V7a5 5 0 0 1 10 0v3M12 14v3',
  eye:'M2 12Q12-5 22 12Q12 29 2 12ZM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  hide:'M3 3l18 18M9 5.5A12 12 0 0 1 22 12l-3 4M6 7Q3 9 2 12q5 9 14 6M10 10a3 3 0 0 0 4 4',
  arrow:'M4 12h16m-6-6 6 6-6 6',back:'M20 12H4m6-6-6 6 6 6',
  pin:'M20 10q0 5-8 12Q4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  play:'M7 4.5v15L19 12Z',pause:'M7 5h3v14H7zM14 5h3v14h-3z',
  prev:'M6 5v14 M18 5l-9 7 9 7z',next:'M18 5v14 M6 5l9 7-9 7z',
  down:'m6 9 6 6 6-6',up:'m6 15 6-6 6 6',close:'M5 5l14 14M5 19 19 5',
  expand:'M14 4h6v6m0-6-7 7M4 14v6h6m-6 0 7-7',
  clock:'M21 12a9 9 0 1 1-9-9q5 0 8 4M20 3v5h-5M12 7v5l3 2',
  code:'m7 7-5 5 5 5M17 7l5 5-5 5m-3-13-4 16',
  swap:'M3 8h17l-4-4M21 16H4l4 4',
  redo:'M4 5v6h6M4 11a8 8 0 1 1 2 7',
  help:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9.5 9a2.5 2.5 0 1 1 4 2l-1.5 1.5V14m0 3v.1',
  click:'M8 8l13 5-6 2-2 6ZM3 3l2 2M10 2v2M2 10h2M4 16l2-2m8-8 2-2',
  check:'m4 12 5 5L20 6'
};
export function ico(id,size=17){
  return '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="'+(['play','pause'].includes(id)?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+strokes[id]+'"/></svg>';
}
export function icons(node){
  for(const el of node.querySelectorAll('[data-icon]'))el.innerHTML=ico(el.dataset.icon,Number(el.dataset.size)||17)
}
