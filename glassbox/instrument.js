// The teaching app runs its own source. Add a probe AFTER each selected
// statement, on the same physical line. A missing or ambiguous anchor is fatal.
// All expressions below are local constants, never built from input.
const marks = {
  'web/login.js': [
    ['const fields =', 'read', 'trace.fields(fields)'],
    ['const complete =', 'check', '{ complete }'],
    ["showError('", 'empty', "{ message: '请把账号和口令都填上。' }"],
    ['openJournal(result', 'home', 'result.user'],
    ['showError(result', 'denied', '{ message: result.message }']
  ],
  'web/api.js': [
    ['const sent =', 'send', 'trace.fields(JSON.parse(request.body))'],
    ['const result =', 'receive', 'trace.inbound(response, result)']
  ],
  'server/login.js': [
    ['const fields =', 'accept', 'trace.fields(fields)'],
    ['const correct =', 'verify', '{ found: !!member, correct, matchCalls: trace.matchCalls }'],
    ['const cookie =', 'session', "{ memberId: member.id, cookie: '••••••' }"],
    ['reply(401,', 'reject', 'trace.outgoing'],
    ['reply(200,', 'respond', 'trace.outgoing']
  ],
  'server/members.js': [
    ['const row =', 'lookup', "{ account: trace.account(account), row: row ? { id: row.id, name: row.name } : null }"]
  ]
};
export const names = Object.keys(marks);
export function instrument(file, source, catalog) {
  const lines = source.split('\n');
  for (const [start, id, data] of marks[file]) {
    const indexes = lines.map((l,i) => l.trimStart().startsWith(start) ? i : -1).filter(i => i >= 0);
    if (indexes.length !== 1) throw Error('Check source marker: ' + file + ' / ' + start);
    const i = indexes[0], pos = { id, file, line: i + 1 };
    if(catalog)catalog.set(id,pos);
    if(id==='verify'){
      const expr='matches(fields.passcode, member)';
      if(lines[i].split(expr).length!==2)throw Error('核对调用位置已变');
      lines[i]=lines[i].replace(expr,'(trace.matchCalls++, '+expr+')');
    }
    if(id==='send')lines[i]=lines[i].replace("fetch('/api/login', request)", "fetch('/api/login', trace.link(request))");
    lines[i] += ' trace.add(' + JSON.stringify(pos) + ', ' + data + ');';
  }
  return lines.join('\n');
}
