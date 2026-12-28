import { findMember, matches } from './members.js';
import { issueSession } from './sessions.js';

export function login(text, reply, trace) {
  // 把前端发来的 JSON 文本拆回账号和口令。
  const fields = JSON.parse(text);

  // 这里核对的是口令，不是又查了一次数据库。
  const member = findMember(fields.account.trim(), trace);
  const correct = member ? matches(fields.passcode, member) : false;

  if (!correct) {
    // 验证未通过，无需签发会话，也不透露哪一项出错。
    const failure = { ok: false, message: '账号或口令不匹配，请再试一次。' };
    reply(401, failure);
    return;
  }

  // 验证通过后，给浏览器一张可以再次出示的临时通行证。
  const cookie = issueSession(member.id);
  const user = { id: member.id, name: member.name };

  // 账号资料随响应正文返回，通行证放在响应头里。
  reply(200, { ok: true, user }, cookie);
}
