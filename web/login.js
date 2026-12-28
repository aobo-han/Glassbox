import { signIn } from './api.js';
import { pending, showError, openJournal } from './page.js';

export async function submit(form, trace) {
  // 从刚才点击的表单里，按名字取出两个输入框的值。
  const fields = Object.fromEntries(new FormData(form));

  // 缺一项就留在当前页，不需要麻烦服务器。
  const complete = Boolean(fields.account.trim() && fields.passcode);
  if (!complete) {
    showError('请把账号和口令都填上。');
    return;
  }

  pending();
  const result = await signIn(fields, trace);
  if (result.ok) {
    // 只有服务器确认通过，才打开这位用户的手记。
    openJournal(result.user);
  } else {
    // 后端拒绝了这次登录，仍然显示输入框。
    showError(result.message);
  }
}
