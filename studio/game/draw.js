// The observation rendering uses the actual draw calls, in the original
// 800 × 500 coordinates. Switching to raw view draws only these calls.
const palette={blue:'#2856d4',black:'#293957',purple:'#8150dc',red:'#d54458',orange:'#db640c'};
const status=(s)=>s['player.velocityY']<0?'上升':s['player.grounded']?'站稳':s['player.velocityY']>0?'下落':'悬停';

function grid(ctx) {
  ctx.fillStyle='#f5f7fd';
  ctx.fillRect(0,0,800,500);
  ctx.fillStyle='#d1d9e9';
  for(let x=20;x<800;x+=20) for(let y=20;y<500;y+=20) ctx.fillRect(x,y,2,2);
}
function trail(ctx,frames,index) {
  let lastX,lastY;
  ctx.beginPath();
  for(let i=Math.max(0,index-28);i<=index;i++) {
    const s=frames[i].state,x=s['player.x']+15,y=s['player.y']+15;
    if(i===0 || lastY==null || Math.abs(lastY-y)>45) ctx.moveTo(x,y);
    else ctx.lineTo(x,y);
    lastX=x;lastY=y;
  }
  ctx.lineCap='round';ctx.strokeStyle='#849bdb';ctx.lineWidth=5;ctx.stroke();
  ctx.setLineDash([6,7]);ctx.strokeStyle='#6d80be';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(lastX,lastY);ctx.lineTo(lastX,500);ctx.stroke();
  ctx.setLineDash([]);
}
function shape(ctx,{x,y,w,h,color}) {
  ctx.fillStyle=palette[color]||color;
  ctx.beginPath();ctx.roundRect(x,y,w,h,Math.min(6,h/2));ctx.fill();
  if(h===10 && color==='purple') {
    ctx.fillStyle='#c8b1ff';
    for(let i=19;i<w-8;i+=15)ctx.fillRect(x+i,y+4,5,2);
  }
  if(h===30){
    ctx.fillStyle='rgba(255,255,255,.38)';ctx.fillRect(x+5,y+3,w-10,3);
    if(color!=='red'){
      ctx.fillStyle='white';ctx.fillRect(x+8,y+11,4,7);ctx.fillRect(x+18,y+11,4,7);
    }else{
      ctx.strokeStyle='white';ctx.lineWidth=3;
      ctx.beginPath();ctx.moveTo(x+9,y+12);ctx.lineTo(x+20,y+22);
      ctx.moveTo(x+20,y+12);ctx.lineTo(x+9,y+22);ctx.stroke();
    }
  }
}
export function render(canvas,frames,index,raw) {
  const ctx=canvas.getContext('2d'), frame=frames[index];
  ctx.save();
  ctx.scale(2,2);ctx.clearRect(0,0,800,500);
  if(raw) {
    for(const {x,y,w,h,color} of frame.rects){
      ctx.fillStyle=color;ctx.fillRect(x,y,w,h);
    }
    for(const {text,x,y,color,font} of frame.texts){
      ctx.fillStyle=color;ctx.font=font;ctx.fillText(text,x,y);
    }
  } else {
    grid(ctx);trail(ctx,frames,index);
    for(const r of frame.rects) shape(ctx,r);
    const s=frame.state;
    const x=s['player.x']+15,y=s['player.y']+15;
    if(y>=0 && y<500 && x>=0 && x<800 && canvas.clientWidth>=280) {
      const right=x<=635;
      const tx=x+(right?50:-50),ty=Math.max(110,Math.min(452,y-65));
      ctx.beginPath();ctx.moveTo(x+(right?16:-16),y-16);
      ctx.lineTo(tx,ty);ctx.lineTo(tx+(right?18:-18),ty);
      ctx.lineWidth=2.5;ctx.strokeStyle='#3855ae';ctx.stroke();
      ctx.fillStyle='#244698';ctx.font='600 25px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign=right?'left':'right';ctx.fillText(status(s),tx+(right?24:-24),ty+8);
    }
  }
  ctx.restore();
}
