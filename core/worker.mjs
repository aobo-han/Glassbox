// Single use, trusted teaching project only. The worker isolates demo state;
// it is not a sandbox for running arbitrary project code.
import { parentPort, workerData } from 'node:worker_threads';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { capture } from '../glassbox/capture.js';
import { names, instrument } from '../glassbox/instrument.js';

const base = new URL('../', import.meta.url);
const modules = new Map(names.map(file => {
  const url = new URL(file, base);
  const text = readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
  return [url.href, instrument(file, text)];
}));
// Same submit, signIn, login, findMember and issueSession implementations.
// Replace only the view and the transport; use the same probes as live mode.
modules.set(new URL('web/page.js', base).href, `
  export function pending() { globalThis.demoView.mode = 'loading' }
  export function showError(error) { Object.assign(globalThis.demoView, {mode:'error', error}) }
  export function openJournal(user) { Object.assign(globalThis.demoView, {mode:'journal', name:user.name}) }
`);
registerHooks({
  load(url, ctx, next) {
    return modules.has(url) ? {format:'module', source:modules.get(url), shortCircuit:true} : next(url, ctx);
  }
});

const { addMember } = await import('../server/members.js');
const { login } = await import('../server/login.js');
const { submit } = await import('../web/login.js');
const { account, passcode } = workerData;
const fields = {
  account: {known:'linxia', other:'synthetic-unknown', empty:''}[account],
  passcode: {matching:'trial-only', different:'trial-other', empty:''}[passcode]
};
addMember(17, 'linxia', '林夏', 'trial-only');
globalThis.demoView = {
  mode:'login', error:'', account:account === 'other' ? '其他账号' : fields.account,
  filled:!!fields.passcode
};
globalThis.FormData = class {
  constructor(form) { return Object.entries(form); }
};
globalThis.fetch = async (path, request) => {
  if (path !== '/api/login' || request.method !== 'POST') throw Error('仅支持本地示例。');
  // Preserve the browser's send-before-receive order. Never forward the
  // session token to the parent or install a cookie in the real browser.
  await Promise.resolve();
  const backend = [], trace = capture(backend);
  login(request.body, (status, body) => { trace.outgoing = {status, body}; }, trace);
  return new Response(JSON.stringify(trace.outgoing.body), {
    status:trace.outgoing.status,
    headers:{ 'X-Glassbox-Events':Buffer.from(JSON.stringify(backend)).toString('base64') }
  });
};
const events = [];
await submit(fields, capture(events, () => ({...globalThis.demoView})));
parentPort.postMessage(events);
