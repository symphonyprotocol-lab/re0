import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JavaScript, run by the image as it is
import { drainOnStop } from '../../deploy/docker/drain.mjs';

/*
 * A real server and a client that keeps connections open, as Caddy does.
 * http.createServer is replaced on a copy of the module, never on Node's own.
 */
describe('the app stopping (deploy/docker/drain.mjs)', () => {
  let server: http.Server | undefined;
  afterEach(() => server?.close());

  async function start() {
    const module = { createServer: http.createServer };
    const signals = new EventEmitter();
    drainOnStop({ module, signals });
    server = module.createServer((request, response) => {
      if (request.url === '/slow') setTimeout(() => response.end('slow'), 300);
      else response.end('fast');
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });
    const get = (path: string) =>
      new Promise<string>((resolve) => {
        http
          .get({ host: '127.0.0.1', port, path, agent }, (response) => {
            response.resume();
            response.on('end', () => resolve(`${response.statusCode} ${response.headers.connection}`));
          })
          .on('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'error'));
      });
    return { signals, get, agent };
  }

  it('keeps connections open until SIGTERM', async () => {
    const { get, agent } = await start();
    expect(await Promise.all([get('/fast'), get('/fast')])).toEqual(['200 keep-alive', '200 keep-alive']);
    agent.destroy();
  });

  it('then ends each connection after its answer, takes no new one, and exits once the last has ended', async () => {
    const { signals, get, agent } = await start();
    /* Two connections, left open and unused. */
    await Promise.all([get('/slow'), get('/slow')]);
    const slow = get('/slow');
    await new Promise((resolve) => setTimeout(resolve, 50));
    signals.emit('SIGTERM');
    const closed = new Promise<number>((resolve) => {
      const at = Date.now();
      server!.close(() => resolve(Date.now() - at));
    });
    /* The other open connection still answers, and closes: it was never closed under a request. */
    expect(await get('/fast')).toBe('200 close');
    /* The answer begun before SIGTERM closes its connection too. */
    expect(await slow).toBe('200 close');
    expect(await get('/fast')).toBe('ECONNREFUSED');
    expect(await closed).toBeLessThan(1_000);
    agent.destroy();
    server = undefined;
  });
});
