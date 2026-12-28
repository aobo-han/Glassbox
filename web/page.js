import { ico, icons } from '../glassbox/icons.js';
const $=id=>document.getElementById(id);
const live=$('content'),template=live.cloneNode(true);
icons(template);
let mode='login',visitor=null;
export function pending(){
  mode='loading';$('error').hidden=true;$('signIn').textContent='登录中…';$('signIn').disabled=true;
}
function ready(){
  $('signIn').innerHTML='登录 '+ico('arrow',19); $('signIn').disabled=false;
  $('passcode').type='password';$('togglePass').innerHTML=ico('eye',19);$('togglePass').setAttribute('aria-label','显示口令');
}
export function showError(message){
  ready();mode='error';$('error').textContent=message;$('error').hidden=false;
}
export function openJournal(user){
  ready();mode='journal';visitor=user;$('nickname').textContent=user.name;
  $('login').hidden=true;$('journal').hidden=false;
}
export function example(bad){
  ready();mode='login';$('error').hidden=true;
  $('account').value='linxia';$('passcode').value=bad?'not-right':'sail2026';
  updateExamples();
}
export function updateExamples(){
  const ok=$('account').value==='linxia'&&$('passcode').value==='sail2026';
  $('wrong').textContent=ok?'换成错误口令':'恢复正确示例';
  document.querySelector('.examples span').textContent=ok?'仅供体验 · 已填入示例':'仅供体验 · 示例已更改';
  if(mode==='error'){$('error').hidden=true;mode='login'}
}
export function loggedOut(){
  visitor=null;$('journal').hidden=true;$('login').hidden=false;example(false);
}
export const hasUser=()=>mode==='journal';
export function snapshot(){
  return {mode, name:visitor?.name, error:mode==='error'?$('error').textContent:'',
    account:$('account').value==='linxia'?'linxia':$('account').value?'其他账号':'',
    filled:!!$('passcode').value};
}
// Draw a read-only reconstruction; never replay a fetch or edit the live form.
let lastFrame;
export function revisit(v){
  const key=JSON.stringify(v);
  if(key===lastFrame)return;
  lastFrame=key;
  document.querySelector('.snapshot')?.remove();
  live.hidden=!!v;
  if(!v)return;
  const copy=template.cloneNode(true);
  const pick=id=>copy.querySelector('#'+id);
  copy.classList.add('snapshot');copy.inert=true;
  pick('account').value=v.account;pick('passcode').value=v.filled?'••••••':'';
  pick('togglePass').hidden=true;
  copy.querySelector('.examples').textContent='历史画面 · 口令已隐藏';
  if(v.mode==='loading')pick('signIn').textContent='登录中…';
  if(v.mode==='error'){pick('error').hidden=false;pick('error').textContent=v.error}
  if(v.mode==='journal'){
    pick('login').hidden=true;pick('journal').hidden=false;pick('nickname').textContent=v.name;
  }
  copy.removeAttribute('id');
  for(const child of copy.querySelectorAll('[id]'))child.removeAttribute('id');
  $('paper').append(copy);
}
