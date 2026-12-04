import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { connect, createServer as createSocket, type AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * scripts/dev/login.mjs against a stand-in for the app. Both listen on this
 * computer, in this test process, and are closed at the end.
 */

const SECRET = 'FAKE_7d1c_sign_in_secret';

describe('the test sign-in page', () => {
  let app: Server;
  let login: Server;
  let appPort = 0;
  let port = 0;
  let output = '';
  let reply: { status: number; headers: Record<string, string | string[]> };
  const seen: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = [];

  /** A request with exactly these headers: fetch would not send another Host. */
  const ask = (method: string, path: string, headers: Record<string, string> = {}, body = '') =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((done, failed) => {
      const sent = request({ host: '127.0.0.1', port, method, path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
        let text = '';
        res.on('data', (data) => (text += data));
        res.on('end', () => done({ status: res.statusCode!, headers: res.headers, text }));
      });
      sent.on('error', failed);
      sent.end(body);
    });
  const own = () => ({ origin: `http://localhost:${port}`, 'content-type': 'application/x-www-form-urlencoded' });

  beforeAll(async () => {
    app = createServer((req, res) => {
      let body = '';
      req.on('data', (data) => (body += data));
      req.on('end', () => {
        seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
        res.writeHead(reply.status, reply.headers).end('{}');
      });
    });
    /* As Next with -H localhost: whichever address that name has first. */
    await new Promise<void>((done) => app.listen(0, 'localhost', done));
    appPort = (app.address() as AddressInfo).port;
    const free = createSocket();
    await new Promise<void>((done) => free.listen(0, '127.0.0.1', done));
    port = (free.address() as AddressInfo).port;
    await new Promise((done) => free.close(done));
    const { startLogin } = await import(/* @vite-ignore */ pathToFileURL(resolve('scripts/dev/login.mjs')).href);
    vi.spyOn(console, 'log').mockImplementation((...args) => void (output += args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args) => void (output += args.join(' ')));
    login = await startLogin({ appBaseUrl: `http://localhost:${appPort}`, port: String(port), secret: SECRET });
  }, 20_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise((done) => login.close(done));
    await new Promise((done) => app.close(done));
  });
  beforeEach(() => {
    seen.length = 0;
    reply = { status: 200, headers: { 'set-cookie': ['re0_session=made-up; Path=/; HttpOnly'] } };
  });

  it('signs in through the app only, and passes on its cookie but never the secret', async () => {
    const result = await ask('POST', '/login', own(), 'name=made-up_1');
    expect([result.status, result.headers.location, result.headers['set-cookie']]).toEqual([303, `http://localhost:${appPort}/rees`, ['re0_session=made-up; Path=/; HttpOnly']]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/api/auth/e2e', body: '{"name":"made-up_1","lang":"zh"}' });
    expect(seen[0]!.headers).toMatchObject({ 'x-e2e-secret': SECRET, host: `localhost:${appPort}` });
    const page = await ask('GET', '/');
    expect(page).toMatchObject({ status: 200, headers: { 'cache-control': 'no-store', 'x-frame-options': 'DENY' } });
    expect(page.headers['content-security-policy']).toContain(`form-action 'self' http://localhost:${appPort}`);
    expect(JSON.stringify([result, page, output])).not.toContain(SECRET);
  });

  it.each([['evil.test'], ['127.0.0.1'], ['localhost'], ['localhost:1']])('refuses another Host (%s), for the page and for signing in', async (host) => {
    const value = host === '127.0.0.1' ? `127.0.0.1:${port}` : host;
    for (const result of [await ask('GET', '/', { host: value }), await ask('POST', '/login', { ...own(), host: value }, 'name=a')]) {
      expect([result.status, result.headers['set-cookie']]).toEqual([403, undefined]);
      expect(result.text).not.toContain('<form');
    }
    expect(seen).toEqual([]);
  });

  it('refuses another Origin, or none', async () => {
    for (const origin of ['http://evil.test', 'null', `http://localhost:${appPort}`, `https://localhost:${port}`, `http://127.0.0.1:${port}`, `http://localhost:${port}.evil.test`, undefined]) {
      const { origin: _own, ...rest } = own();
      const result = await ask('POST', '/login', { ...rest, ...(origin === undefined ? {} : { origin }) }, 'name=a');
      expect([origin, result.status, result.headers['set-cookie']]).toEqual([origin, 403, undefined]);
    }
    expect(seen).toEqual([]);
  });

  it('refuses other paths, methods and names', async () => {
    expect((await ask('GET', '/login')).status).toBe(404);
    expect((await ask('POST', '/', own(), 'name=a')).status).toBe(403);
    expect((await ask('PUT', '/login', own(), 'name=a')).status).toBe(403);
    for (const name of ['', 'a b', '../x', 'a'.repeat(41), '%3Cscript%3E']) expect((await ask('POST', '/login', own(), `name=${name}`)).status).toBe(400);
    expect((await ask('POST', '/login', own(), `name=${'a'.repeat(2_000)}`)).status).toBe(413);
    expect(seen).toEqual([]);
  });

  it('never follows a redirect with the secret, and signs nobody in without a cookie', async () => {
    reply = { status: 307, headers: { location: `http://localhost:${appPort}/elsewhere`, 'set-cookie': ['re0_session=made-up'] } };
    const redirected = await ask('POST', '/login', own(), 'name=a');
    expect([redirected.status, redirected.headers['set-cookie']]).toEqual([502, undefined]);
    expect(seen.map((one) => one.url)).toEqual(['/api/auth/e2e']);
    for (const next of [{ status: 200, headers: {} as Record<string, string[]> }, { status: 404, headers: { 'set-cookie': ['re0_session=made-up'] } }]) {
      reply = next;
      const result = await ask('POST', '/login', own(), 'name=a');
      expect([result.status, result.headers['set-cookie']]).toEqual([502, undefined]);
    }
  });

  it('listens on this computer only', async () => {
    expect(login.address()).toMatchObject({ address: '127.0.0.1', port });
    /* A server on every address would answer here too. */
    const outcome = await new Promise((done) => {
      const socket = connect({ host: '::1', port });
      socket.on('connect', () => done('connected'));
      socket.on('error', () => done('refused'));
    });
    expect(outcome).toBe('refused');
  });

  it('says why when its port is taken, and starts nothing', async () => {
    const { startLogin } = await import(/* @vite-ignore */ pathToFileURL(resolve('scripts/dev/login.mjs')).href);
    await expect(startLogin({ appBaseUrl: `http://localhost:${appPort}`, port: String(port), secret: SECRET })).rejects.toMatchObject({ code: 'EADDRINUSE' });
  });
});
