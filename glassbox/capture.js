// Only display public demo names. Raw credentials never enter a trace.
export function capture(events, view = () => ({}), operation = '') {
  return {
    matchCalls:0,
    link(request) {
      return operation ? {...request,headers:{...request.headers,'X-GB-Operation':operation}} : request;
    },
    account: s => s === 'linxia' ? s : s ? '其他账号（已隐藏）' : '',
    fields(f) {
      return { account: this.account(f.account), passcode: f.passcode ? '••••••' : '' };
    },
    add(pos, value) { events.push({ ...pos, value, time: Date.now(), view: view() }); },
    inbound(res, result) {
      const encoded = res.headers.get('X-Glassbox-Events');
      if (!encoded) throw Error('missing trace');
      const buffer = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const steps = JSON.parse(new TextDecoder().decode(buffer));
      for (const step of steps) events.push({ ...step, view: view() });
      return { status: res.status, body: result };
    }
  };
}
