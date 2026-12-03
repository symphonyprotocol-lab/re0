import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError, StorageReadOnlyError, StorageUnsupportedError } from '@/lib/infra/storage-settings';

/*
 * Everything that changes files, or rows together with files, stops before
 * it touches either. The database here only writes down that it was asked
 * for; so do Vercel's SDK and the rate limiter, which counts in the database.
 */
const used = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('@/lib/infra/db', async (original) => ({
  ...(await original<typeof import('@/lib/infra/db')>()),
  db: () => {
    used.list.push('database');
    throw new Error('the database was used');
  },
}));
vi.mock('@vercel/blob', async (original) => ({
  ...(await original<typeof import('@vercel/blob')>()),
  ...Object.fromEntries(['get', 'head', 'list', 'put', 'del'].map((name) => [name, async () => void used.list.push(name)])),
}));
vi.mock('@vercel/blob/client', () => ({ generateClientTokenFromReadWriteToken: async () => void used.list.push('token') }));
vi.mock('@aws-sdk/client-s3', () => {
  used.list.push('s3');
  return {};
});
vi.mock('@/lib/http/rate-limit', () => ({ rateLimited: async () => void used.list.push('rate limit') }));
const signedIn = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock('@/lib/http/session', () => ({ apiUser: async () => signedIn.user ?? new Response(null, { status: 401 }) }));

const { purgeOrphanUploads } = await import('@/lib/services/upload-reaper');
const { purgeRemovedWorkspaceBlobs } = await import('@/lib/services/removed-workspace-blobs');
const { purgeTrash } = await import('@/lib/services/knowledge-library');
const { kycUploadTicket, purgeKycFiles } = await import('@/lib/services/kyc');
const { abandonExports, cancelExport, generateScript } = await import('@/lib/services/video');

const ID = '6f1c3a52-6c55-4a8e-9d0e-2f6ad0c1a111';
const S3 = { STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://files.example.test', S3_REGION: 'us-east-1', S3_BUCKET: 'test-bucket', S3_ACCESS_KEY_ID: 'made-up-id', S3_SECRET_ACCESS_KEY: 'made-up-secret', S3_FORCE_PATH_STYLE: 'true' };
const modes: [string, Record<string, string>, string][] = [
  ['Vercel, read-only', { STORAGE_READ_ONLY: 'true' }, 'storage_read_only'],
  ['S3, read-only', { ...S3, STORAGE_READ_ONLY: 'true' }, 'storage_read_only'],
  ['S3', S3, 'storage_unsupported'],
  ['a wrong read-only setting', { STORAGE_READ_ONLY: '1' }, 'storage_unavailable'],
  ['an empty driver', { STORAGE_DRIVER: '' }, 'storage_unavailable'],
];

beforeEach(() => {
  used.list.length = 0;
  signedIn.user = { id: ID };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('CRON_SECRET', 'made-up-cron-secret');
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_teststore_secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const set = (env: Record<string, string>) => Object.entries(env).forEach(([name, value]) => vi.stubEnv(name, value));

const jobs: [string, () => Promise<unknown>][] = [
  ['purgeOrphanUploads', () => purgeOrphanUploads()],
  ['purgeRemovedWorkspaceBlobs', () => purgeRemovedWorkspaceBlobs()],
  ['purgeTrash', () => purgeTrash()],
  ['purgeKycFiles', () => purgeKycFiles()],
  ['kycUploadTicket', () => kycUploadTicket(ID, { contentType: 'image/png', size: 1 })],
  ['cancelExport', () => cancelExport(ID, ID, ID)],
  ['abandonExports', () => abandonExports()],
  ['generateScript', () => generateScript(ID, ID)],
];

describe('jobs', () => {
  for (const [mode, env] of modes) {
    it.each(jobs)(`${mode}: %s stops first`, async (_, job) => {
      set(env);
      const error = await job().then(() => null, (reason: unknown) => reason);
      expect(error).toBeInstanceOf(StorageError);
      expect(used.list).toEqual([]);
    });
  }

  it.each(jobs)('%s still runs when nothing is set', async (_, job) => {
    await job().catch(() => undefined);
    expect(used.list.length).toBeGreaterThan(0);
  });

  it('say which refusal it was', async () => {
    set(S3);
    await expect(purgeTrash()).rejects.toBeInstanceOf(StorageUnsupportedError);
    vi.stubEnv('STORAGE_READ_ONLY', 'true');
    await expect(purgeTrash()).rejects.toBeInstanceOf(StorageReadOnlyError);
  });
});

describe('routes', () => {
  const crons = ['purge-uploads', 'purge-trash', 'purge-kyc-files', 'abandon-exports'];
  const cron = async (name: string, secret: string) => {
    const { GET } = (await import(`../../app/api/cron/${name}/route.ts`)) as { GET: (request: NextRequest) => Promise<Response> };
    return GET(new NextRequest(`http://localhost/api/cron/${name}`, { headers: { authorization: `Bearer ${secret}` } }));
  };

  for (const [mode, env, code] of modes) {
    it.each(crons)(`${mode}: %s fails out loud, only for the scheduler`, async (name) => {
      set(env);
      const response = await cron(name, 'made-up-cron-secret');
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: code });
      expect((await cron(name, 'wrong')).status).toBe(401);
      expect(used.list).toEqual([]);
    });

    it(`${mode}: no upload ticket, after signing in and before the rate limit`, async () => {
      set(env);
      for (const [path, input] of [
        ['upload-token', { purpose: 'avatar', contentType: 'image/png', size: 1 }],
        ['upload-token', { purpose: 'post-image', contentType: 'image/png', size: 1 }],
        ['upload-token', { purpose: 'document', fileName: 'a.pdf', size: 1 }],
        ['upload-token', { purpose: 'audio', fileName: 'a.mp3', size: 1 }],
        ['billing/kyc/upload', { contentType: 'image/png', size: 1 }],
      ] as const) {
        const { POST } = path === 'upload-token' ? await import('@/app/api/upload-token/route') : await import('@/app/api/billing/kyc/upload/route');
        const ask = () => POST(new NextRequest(`http://localhost/api/${path}`, { method: 'POST', body: JSON.stringify(input) }));
        signedIn.user = { id: ID };
        const response = await ask();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ error: code });
        signedIn.user = null;
        expect((await ask()).status).toBe(401);
      }
      expect(used.list).toEqual([]);
    });

    it(`${mode}: no export is cancelled`, async () => {
      set(env);
      const { DELETE } = await import('@/app/api/rees/[id]/video/exports/[exportId]/route');
      const response = await DELETE(new NextRequest('http://localhost/x', { method: 'DELETE' }), { params: Promise.resolve({ id: ID, exportId: ID }) });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: code });
      expect(used.list).toEqual([]);
    });
  }

  it('give out a Vercel upload ticket as before when nothing is set', async () => {
    const { POST } = await import('@/app/api/upload-token/route');
    const response = await POST(new NextRequest('http://localhost/api/upload-token', { method: 'POST', body: JSON.stringify({ purpose: 'avatar', contentType: 'image/png', size: 1 }) }));
    expect(response.status).toBe(200);
    expect(used.list).toEqual(['rate limit', 'token']);
  });
});
