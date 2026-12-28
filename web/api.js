export async function signIn(fields, trace) {
  // 把表单打包成一段 JSON 文本，告诉后端这是一份登录申请。
  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields)
  };

  // 发出请求。这时还不知道服务器是否会同意登录。
  const sent = fetch('/api/login', request);
  const response = await sent;

  // 把服务器回的文本读成数据，交回登录页。
  const result = await response.json();
  return result;
}
