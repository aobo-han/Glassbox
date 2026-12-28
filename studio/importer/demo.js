import {digest} from './project.js';

// The bundled example goes through exactly the same compiler, runtime and
// replay as an imported index.html. No event addresses or answers live here.
const art=[
  ['meili','梅里雪山','云南 · 迪庆','#f6ceaa',`
    <circle cx="64" cy="37" r="22" fill="#fff0be"/>
    <path fill="#fff0d0" d="M202 27h70q-13-7-24-3-10-13-23-2-21-1-23 5M14 48h59q-16-4-20-2-3-7-13-2-22-2-26 4"/>
    <path fill="#cd9079" d="M0 74 31 50 54 66 80 46 102 62 138 56 192 38 222 55 246 47 280 70V130H0"/>
    <path fill="#966b70" d="M0 110 66 72 86 52 94 61 112 40 128 44 152 10 187 57 202 45 232 83 269 71 280 87V130H0"/>
    <path fill="#fae3ce" d="m62 75 24-23 8 9 18-21 16 4 24-34 35 47 15-12 30 38-28-22 4 10-15-13-12 8-5-15-17-14 2 17-12-17-22 27 7-18-16 11-3-8-11 14-12 4-7-7"/>
    <path fill="#f6b57f" d="m152 10-7 24-18 23 9-16-12 7M186 57l-13-8 11 19-19-17"/>
    <path fill="#626173" d="M0 78 62 98 158 73 199 83 280 62V130H0"/>
    <path fill="#424d53" d="M0 84Q99 108 162 100T280 80V130H0"/>
    <path fill="#293c3c" d="M0 130V99l12-4-2-4 6 3 4-16 7 15-3 3 9 4 6-15 8 17 11-3 5-16 9 18 5-5 9 8Q187 130 280 91V130"/>
    <path stroke="#744649" fill="none" d="m92 28 6 3 5-5m-18 8 4 2 3-3"/>
  `],
  ['dongji','东极岛','浙江 · 舟山','#a6dbe1',`
    <path fill="#fdf3d7" d="M0 28q11-14 22-8 15-17 31-3 9-2 16 8l43 3ZM154 41q11-8 26-4 12-15 34-7 12-2 22 6l44 5Z"/>
    <path fill="#719ba2" d="M0 62Q34 43 45 49T65 48Q84 50 94 62M150 62Q163 49 180 54L204 62"/>
    <path fill="#2d8194" d="M0 60 H280V130H0"/>
    <path fill="#389da7" d="M0 76Q69 65 182 72L280 70V130H0"/>
    <path fill="#71c9c3" d="M0 106Q88 79 199 99T280 78V130H0"/>
    <path fill="#245761" d="M280 48 230 71 196 76 156 87 131 112 235 125 280 106"/>
    <path fill="#547e59" d="M280 38 229 60 188 65 164 78 184 87 243 82 280 55"/>
    <path fill="#b3af6b" d="M147 93 209 73 229 76 199 85 192 103"/>
    <path fill="#faf1d1" d="M184 65 189 24H198L203 65M167 69V57H183V69"/>
    <path fill="#d56a4d" d="M185 27 193 20 202 27ZM186 43H200V50H186M163 58l12-8 11 8"/>
    <path fill="#243945" d="M191 30H196V36H191M173 61H176V66H173M75 91H92L89 95H78"/>
    <path fill="#fff4d0" d="m83 69-8 20h8zm2 6v14h8z"/>
    <path fill="none" stroke="#edf8e1" stroke-width="1.8" d="M0 97h52m-18-15h32m26 17 25 1m-6-23h28m-14-9h31M16 116h91m41 1 46 6m-72-15 10-4"/>
    <path fill="#274d42" d="M119 130 204 114 225 92 280 77V130"/>
    <path stroke="#164449" fill="none" d="m108 32 6 3 7-6m12 11 4 3 3-4"/>
  `],
  ['longji','龙脊梯田','广西 · 桂林','#d2d6ad',`
    <circle cx="204" cy="31" r="18" fill="#fff1b6"/>
    <path fill="#ebebcf" d="M0 30q21-1 51-9 12-1 21 5l80 4m9 10 31-4q29-14 42-1 35 3 46 2v6Z"/>
    <path fill="#93b095" d="M0 37q39 3 69 17 14-20 23-21 16 2 22 16 18-33 32-18 14 19 27 15 18-8 39 8 38-15 68-18v63H0"/>
    <path fill="#447468" d="M0 80Q38 33 70 60T159 58Q236 27 280 59V130H0"/>
    <path fill="#305d4e" d="M0 66Q58 41 117 80T256 67L280 86V130H0"/>
    <path fill="#a4bb6b" d="M0 72Q47 53 96 77T234 79L280 72V130H0"/>
    <path stroke="#597f46" stroke-width="5" fill="none" d="M0 81Q43 63 87 81T206 89Q227 88 280 76M0 93Q42 71 82 89T186 99Q231 101 280 82M0 105Q46 81 76 99T167 110Q213 115 280 90M0 124Q50 93 78 112T157 125Q241 123 280 99"/>
    <path fill="#244c3f" d="M0 53q36 30 112 63l30 14H0M216 130q35-16 64-35v35"/>
    <path fill="#ffd7a6" d="M88 74V62H112V79M118 77V65H138V81M146 82V70H163V83"/>
    <path fill="#523e34" d="m81 62 20-10 17 10m-5 4 17-9 13 9m-1 5 10-8 15 8M96 68h6v7h-6M124 70h6v9h-6"/>
    <path fill="#163f32" d="M51 98l12-46 13 47-7-3 11 16H49l8-16M6 106l15-69 13 66"/>
  `],
  ['mingsha','鸣沙山','甘肃 · 敦煌','#f4ce96',`
    <circle cx="110" cy="40" r="28" fill="#fff0ba"/>
    <path fill="#d99b60" d="M0 69Q41 32 89 63T173 52Q218 28 280 57V130H0"/>
    <path fill="#efb261" d="M0 45q54 33 96 27t62-3q-52 11-44 24t-114 7Z"/>
    <path fill="#bd6840" d="M0 77Q55 63 91 79T186 83L280 69V130H0"/>
    <path fill="#ffcd77" d="M0 107q79-19 122-18t87-24q41-19 71-17v82H0Z"/>
    <path fill="#d67d41" d="M280 48Q241 61 211 85T102 111L81 130H280"/>
    <path fill="#8e4e33" d="M0 102q60-15 129 11t151-2v19H0"/>
    <path stroke="#603c31" stroke-width="1.7" fill="#603c31" d="m48 93 1-7 4-3 6 3 5-2 1-5h3l-2 8-6 1-1 6-1-6h-7l1 6m22 0 1-8 3-2 6 3 4-2 1-5h3l-2 8-5 1-1 5-1-5h-6v5"/>
    <path stroke="#904b3a" fill="none" d="m39 31 6 4 5-6m7 10 4 2 3-3"/>
  `]
];
const heart='<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 5.8a5.7 5.7 0 0 0-8 0l-.8.8-.8-.8a5.7 5.7 0 0 0-8 8L12 22l8.8-8.2a5.7 5.7 0 0 0 0-8Z"/></svg>';
const html=`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>山海足迹</title>
  <link rel="stylesheet" href="theme.css">
</head>
<body>
  <header>
    <h1><svg viewBox="0 0 32 26" width="29" height="26" aria-hidden="true"><path fill="#265c49" d="M0 23 10 7l4 6L21 1l11 22Z"/><circle fill="#df894e" cx="5" cy="5" r="3.2"/><path d="m13 23 8-14 4 7-4-3-4 10" fill="#fff"/></svg>山海足迹</h1>
    <nav aria-label="筛选">
      <button id="all" aria-pressed="true">全部</button>
      <button id="saved" aria-pressed="false">已收藏 <span id="total">0</span></button>
    </nav>
  </header>
  <main>
${art.map(([id,name,area,sky,scene])=>`    <article data-place="${id}">
      <svg class="scene" viewBox="0 0 280 130" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect width="280" height="130" fill="${sky}"/>${scene}      </svg>
      <div><strong>${name}</strong><span>${area}</span></div>
      <button class="heart" aria-label="收藏${name}" aria-pressed="false">${heart}</button>
    </article>`).join('\n')}
  </main>
  <p id="empty" hidden>还没有收藏，回到「全部」选一处风景吧。</p>
  <script src="favorites.js"></script>
  <script src="gallery.js"></script>
</body>
</html>`;
const css=`* { box-sizing: border-box }
body {
  margin: 0; padding: 18px 5%; color: #1f3c34; background: #faf9f4;
  font: 14px/1.4 "Segoe UI","Microsoft YaHei UI",sans-serif;
}
header, h1, nav, article div {display: flex; align-items: center}
header, article div {justify-content: space-between}
header {margin: 0 0 15px; gap: 10px; flex-wrap: wrap}
h1 {gap: 8px; margin: 0; font-size: 20px; letter-spacing: .05em}
nav {gap: 3px}
button {font: inherit; font-size: 13px; font-weight: 550; border: 0; cursor: pointer; background: none; color: #496159; padding: 8px 12px; border-radius: 20px}
button:focus-visible {outline: 3px solid #2468af; outline-offset: 1px}
nav button:hover {background: #e3e9dd}
nav button[aria-pressed="true"] {background: #255b47; color: white}
main {display: grid; grid-template-columns: 1fr 1fr; gap: 14px}
article {position: relative; background: white; border-radius: 13px; overflow: hidden; box-shadow: 0 1px 3px #394d321a}
.scene {display: block; width: 100%; height: clamp(76px, calc(50vh - 105px), 29vw)}
article div {padding: 11px 14px; gap: 2px; flex-wrap: wrap}
strong {font-size: 15px}
article span, p {font-size: 12px; color: #586e62}
p {margin: 52px auto; text-align: center; font-size: 14px}
.heart {position: absolute; right: 9px; top: 9px; background: #fffef5ee; line-height: 0; padding: 8px; color: #204c3c}
.heart:hover {background: white; color: #bc4230}
.heart svg {pointer-events: none; fill: none; stroke: currentColor; stroke-width: 1.9}
.heart[aria-pressed="true"] svg {fill: #d64e41; stroke: #d64e41}
@media (max-width: 480px){
  body {padding: 13px}
  h1 {font-size: 17px}
  main {gap: 10px}
  header {margin-bottom: 12px}
  article div {padding: 8px 9px; align-items: start; flex-direction: column}
  article span {font-size: 11px}
  strong {font-size: 14px}
  button {font-size: 12px; padding: 8px}
}
@media (max-width: 300px){main {grid-template-columns: 1fr}}
@media (prefers-reduced-motion: no-preference){button {transition: background-color .15s, color .15s}}`;
const store=`const storageKey = '旅途收藏';

function loadFavorites() {
  const saved = localStorage.getItem(storageKey);
  return saved ? JSON.parse(saved) : [];
}

function saveFavorites(places) {
  localStorage.setItem(storageKey, JSON.stringify(places));
}`;
const gallery=`const cards = document.querySelectorAll('[data-place]');
const all = document.querySelector('#all');
const saved = document.querySelector('#saved');
const total = document.querySelector('#total');
const empty = document.querySelector('#empty');
const favorites = loadFavorites();
let onlySaved = false;

function display() {
  total.textContent = favorites.length;
  cards.forEach(card => {
    const active = favorites.includes(card.dataset.place);
    const button = card.querySelector('button');
    button.setAttribute('aria-pressed', active);
    const place = card.querySelector('strong').textContent;
    button.setAttribute('aria-label', (active ? '取消收藏' : '收藏') + place);
    card.hidden = onlySaved && !active;
  });
  empty.hidden = !(onlySaved && favorites.length === 0);
}

function toggleFavorite(place) {
  const index = favorites.indexOf(place);
  if (index === -1) favorites.push(place);
  else favorites.splice(index, 1);
  saveFavorites(favorites);
  display();
}

function filter(showSaved) {
  onlySaved = showSaved;
  all.setAttribute('aria-pressed', !showSaved);
  saved.setAttribute('aria-pressed', showSaved);
  display();
}

cards.forEach(card => {
  const button = card.querySelector('button');
  button.addEventListener('click', () => toggleFavorite(card.dataset.place));
});
all.addEventListener('click', () => filter(false));
saved.addEventListener('click', () => filter(true));
display();`;

export function demo(){
  const sources={'index.html':html,'favorites.js':store,'gallery.js':gallery,'theme.css':css};
  return {name:'山海足迹',id:'journey',entry:'index.html',version:digest(sources),sources};
}
