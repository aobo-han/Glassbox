export function clearCoat(){
  document.querySelector('#coat').textContent='已领取';
}
export function checkCase(){
  const box=document.querySelector('#case');
  box.textContent='核对中';
  setTimeout(()=>{
    box.textContent='已领取';
  },35);
}
