import {clearCoat, checkCase} from './shelves.js';
import {deliverBag} from './bags.js';

const q=selector=>document.querySelector(selector);
let opened=0;
q('.bins').addEventListener('click',()=>{
  q('#opens').textContent=String(++opened);
});
q('#settle').addEventListener('click',()=>{
  clearCoat();
  checkCase();
  deliverBag();
  q('#rack').className='closed';
  q('#count').textContent='3';
  localStorage.setItem('claimed','3');
});
q('#next').addEventListener('click',()=>{
  q('#bag').textContent='新寄存';
});
