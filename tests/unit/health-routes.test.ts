import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const connect = vi.hoisted(() => vi.fn());
vi.mock('@/lib/infra/db', () => ({ db: () => ({ $client: { connect, waitingCount: 0, idleCount: 1, totalCount: 1, options: { max: 10 } } }) }));

/** The route keeps its last answer, so each test loads its own copy. */
async function readyz() {
  vi.resetModules();
  return (await import('@/app/api/readyz/route')).GET();
}

describe('health routes', () => {
  beforeEach(() => {
    vi.stubEnv('RE0_ENV', 'test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    connect.mockReset();
  });

  it('/api/livez answers without the database', async () => {
    const { GET } = await import('@/app/api/livez/route');
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('/api/readyz is 200 when the database answers', async () => {
    connect.mockResolvedValue({ on: vi.fn(), off: vi.fn(), query: vi.fn(async () => undefined), release: vi.fn() });
    const response = await readyz();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('/api/readyz is 503 and says nothing about why when it does not', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    connect.mockRejectedValue(new Error('password authentication failed for user "re0_app" at postgres:5432'));
    const response = await readyz();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('{"status":"unavailable"}');
  });

  it('are not there, and do nothing, anywhere but on a server of our own', async () => {
    vi.stubEnv('RE0_ENV', undefined);
    const livez = (await import('@/app/api/livez/route')).GET();
    expect(livez.status).toBe(404);
    for (let i = 0; i < 3; i++) expect((await readyz()).status).toBe(404);
    expect(connect).not.toHaveBeenCalled();
  });
});
