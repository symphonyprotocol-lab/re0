/*
 * The local test sign-in page, started by `npm run dev` on this computer only.
 * It signs in through the app's own /api/auth/e2e (only under `next dev`) and
 * hands the session cookie to the browser: ports of the same host name share
 * cookies. A name that was not used before makes a new test account.
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const page = (note = '') => `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>re0 本地测试登录</title>
<style>
body{font:16px/1.6 -apple-system,"PingFang SC",sans-serif;max-width:420px;margin:48px auto;padding:0 16px;color:#20223a}
button,input{font:inherit;padding:10px 14px;border-radius:12px;border:1px solid #d9dae6;box-sizing:border-box}
form{display:flex;gap:8px;margin-top:20px}input{flex:1;min-width:0}button{background:#fff;cursor:pointer}
label{display:block}small{color:#6b6d85}.note{background:#fff1ec;padding:10px 14px;border-radius:12px}
</style>
<h1>re0 本地测试登录</h1>
${note ? `<p class="note" role="status">${note}</p>` : ''}
<form method="post" action="/login"><input name="name" required autofocus maxlength="40" pattern="[A-Za-z0-9_\\-]+" aria-label="测试账号名" placeholder="测试账号名"><button>登录</button></form>
<p><small>用英文字母、数字、- 和 _。以前用过的名字会登录同一个测试账号，新名字会新建一个空账号。</small></p>
</html>`;

/**
 * The page for `appBaseUrl` on 127.0.0.1:`port`, as `npm run dev` starts it.
 * Answers the server once it listens; an error to listen is thrown.
 */
export function startLogin({ appBaseUrl, port, secret }) {
  const APP_BASE_URL = appBaseUrl;
  const LOGIN_PORT = port;
  const E2E_LOGIN_SECRET = secret;
  const SELF = `http://localhost:${LOGIN_PORT}`;
  const send = (res, status, body) => {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'same-origin',
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      /* form-action also covers the redirect to the app after signing in. */
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${APP_BASE_URL}; base-uri 'none'; frame-ancestors 'none'`,
    });
    res.end(body);
  };

  async function signIn(req, res) {
    let body = '';
    for await (const part of req) {
      body += part;
      if (body.length > 1_000) return send(res, 413, page('没有登录：名字太长。'));
    }
    const name = new URLSearchParams(body).get('name') ?? '';
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) return send(res, 400, page('没有登录：名字只能用英文字母、数字、- 和 _，最多 40 个字符。'));
    try {
      const reply = await fetch(`${APP_BASE_URL}/api/auth/e2e`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-e2e-secret': E2E_LOGIN_SECRET },
        body: JSON.stringify({ name, lang: 'zh' }),
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
      });
      const cookies = reply.headers.getSetCookie();
      if (!reply.ok || cookies.length === 0) return send(res, 502, page(`没有登录：网站返回 ${reply.status}。请看启动窗口里的报错。`));
      res.writeHead(303, { location: `${APP_BASE_URL}/rees`, 'set-cookie': cookies, 'cache-control': 'no-store' });
      res.end();
    } catch {
      send(res, 502, page('没有登录：网站还没准备好，等几秒再试。'));
    }
  }

  const server = http.createServer((req, res) => {
    /* Only this page may sign in: another site cannot switch the account. */
    if (req.headers.host !== `localhost:${LOGIN_PORT}`) return send(res, 403, `请打开 ${SELF}`);
    if (req.method === 'GET') return send(res, req.url === '/' ? 200 : 404, page());
    if (req.method !== 'POST' || req.url !== '/login' || req.headers.origin !== SELF) return send(res, 403, page('没有登录：请从这个页面点登录。'));
    signIn(req, res).catch(() => res.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(LOGIN_PORT), '127.0.0.1', () => resolve(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { APP_BASE_URL, LOGIN_PORT, E2E_LOGIN_SECRET } = process.env;
  startLogin({ appBaseUrl: APP_BASE_URL, port: LOGIN_PORT, secret: E2E_LOGIN_SECRET }).catch((error) => {
    console.error(`The sign-in page could not start (${error.code}).`);
    process.exit(1);
  });
  /* Ends with the launcher, however that ends. */
  process.on('disconnect', () => process.exit(0));
}
