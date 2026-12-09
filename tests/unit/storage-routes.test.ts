import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeS3 } from '../fixtures/fake-s3';

const user = '6f1c3a52-6c55-4a8e-9d0e-2f6ad0c1a111';
const file = '0c8f4f43-1f0a-4cf5-9f44-8a4c7bd5e222';
const reeId = '1d2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d';

/* Who may see what is the database's call: here, switches. */
const access = vi.hoisted(() => ({ user: null as { id: string } | null, administrator: null as { id: string } | null, owner: false, cover: false, postImage: false, thumb: false, fileName: '报告 (1).pdf', audits: 0, deleted: false }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock('@/lib/http/session', () => ({ currentUser: async () => access.user, apiUser: async () => access.user ?? new Response(null, { status: 401 }) }));
vi.mock('@/lib/http/admin', () => ({ currentAdministrator: async () => access.administrator, apiAdministrator: async () => access.administrator ?? new Response(null, { status: 401 }) }));
vi.mock('@/lib/services/post-images', () => ({
  visiblePostImage: async (id: string) =>
    access.postImage ? { pathname: `post-images/${user}/${id}.png`, contentType: 'image/png', thumbPathname: access.thumb ? `post-images/${user}/${id}.thumb.jpg` : null } : null,
}));
vi.mock('@/lib/services/public-rees', () => ({ coverVisibleTo: async () => access.cover }));
vi.mock('@/lib/services/rees', () => ({ ownedRee: async () => (access.owner ? { id: reeId } : null) }));
vi.mock('@/lib/services/knowledge', () => ({ knowledgeFile: async () => ({ pathname: `knowledge/${user}/${file}/${access.fileName}`, fileName: access.fileName, kind: 'document' }) }));
/* Just enough for `kycFiles`: one record, and a count of transactions (its audit rows). */
vi.mock('@/lib/infra/db', async (original) => ({
  ...(await original<typeof import('@/lib/infra/db')>()),
  db: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: file, userId: user, documentBlob: `kyc/${user}/a.png`, selfieBlob: `kyc/${user}/b.png`, filesDeletedAt: access.deleted ? new Date() : null }] }) }) }),
    transaction: async () => void (access.audits += 1),
  }),
}));
vi.mock('@vercel/blob', async (original) => ({
  ...(await original<typeof import('@vercel/blob')>()),
  issueSignedToken: async () => ({}),
  presignUrl: async () => ({ presignedUrl: 'https://signed.example.test/' }),
}));

const media = await import('@/app/media/[...path]/route');
const knowledge = await import('@/app/api/rees/[id]/knowledge/[kid]/file/route');
const identity = await import('@/app/api/admin/kyc/[id]/files/route');

const store = new FakeS3();
let endpoint = '';
let logged = '';

beforeAll(async () => {
  endpoint = await store.start();
});
afterAll(() => store.stop());
beforeEach(() => {
  store.reset();
  Object.assign(access, { user: null, administrator: null, owner: false, cover: false, postImage: false, thumb: false, fileName: '报告 (1).pdf', audits: 0, deleted: false });
  logged = '';
  for (const level of ['error', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation((...parts) => void (logged += parts.join(' ')));
  for (const [name, value] of Object.entries({ STORAGE_DRIVER: 's3', STORAGE_READ_ONLY: 'true', S3_ENDPOINT: endpoint, S3_REGION: 'us-east-1', S3_BUCKET: 'test-bucket', S3_ACCESS_KEY_ID: 'made-up-id', S3_SECRET_ACCESS_KEY: 'made-up-secret', S3_FORCE_PATH_STYLE: 'true', S3_ALLOW_HTTP: 'true' })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const getMedia = (path: string, method = 'GET') =>
  media.GET(new NextRequest(`http://localhost/media/${path}`, { method }), { params: Promise.resolve({ path: path.split('?')[0]!.split('/') }) });
const getFile = (headers: Record<string, string> = {}, query = '', method = 'GET') =>
  knowledge.GET(new NextRequest(`http://localhost/x${query}`, { headers, method }), { params: Promise.resolve({ id: reeId, kid: file }) });
const getIdentity = () => identity.POST(new NextRequest('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id: file }) });

/** A 503 that says only that, is not kept, and leaves nothing private in the log. */
async function unavailable(response: Response, code = 'storage_unavailable') {
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ error: code });
  for (const part of [user, file, 'made-up', endpoint, 'Signature']) expect(logged).not.toContain(part);
}

describe('/media from S3', () => {
  const avatar = `avatars/${user}/${file}.webp`;
  const cover = `ree-covers/${reeId}/${file}.png`;

  it('serves an avatar with the same headers as from Vercel Blob', async () => {
    store.objects.set(avatar, { body: Buffer.from('picture'), type: 'image/webp' });
    const response = await getMedia(avatar);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('picture');
    expect(Object.fromEntries(response.headers)).toEqual({ 'content-type': 'image/webp', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
  });

  it('asks for a cover or a post image only once its own check allows it', async () => {
    store.objects.set(cover, { body: Buffer.from('cover'), type: 'image/png' });
    store.objects.set(`post-images/${user}/${file}.png`, { body: Buffer.from('image'), type: 'image/png' });
    expect((await getMedia(cover)).status).toBe(404);
    expect((await getMedia(`post-images/${file}`)).status).toBe(404);
    expect(store.seen).toEqual([]);
    access.cover = true;
    access.postImage = true;
    const allowed = await getMedia(cover);
    expect(await allowed.text()).toBe('cover');
    expect(allowed.headers.get('cache-control')).toBe('private, no-store');
    const image = await getMedia(`post-images/${file}`);
    expect(await image.text()).toBe('image');
    expect(image.headers.get('cache-control')).toBe('private, max-age=300');
    access.administrator = { id: user };
    const watched = await getMedia(`post-images/${file}`);
    expect(await watched.text()).toBe('image');
    expect(watched.headers.get('cache-control')).toBe('private, no-store');
  });

  it('shows the image when its thumbnail is missing, but not when storage fails', async () => {
    Object.assign(access, { postImage: true, thumb: true });
    store.objects.set(`post-images/${user}/${file}.png`, { body: Buffer.from('image'), type: 'image/png' });
    expect(await (await getMedia(`post-images/${file}?size=thumb`)).text()).toBe('image');
    store.override = (request, response) => request.url!.includes('.thumb.') && (FakeS3.error(response, 403, 'AccessDenied'), true);
    await unavailable(await getMedia(`post-images/${file}?size=thumb`));
  });

  it('never serves identity files, knowledge files or anything else', async () => {
    Object.assign(access, { user: { id: user }, administrator: { id: user }, owner: true, cover: true });
    for (const path of [`kyc/${user}/${file}.png`, `knowledge/${user}/${file}/a.png`, `workspace/${file}/a.png`, 'avatars/x/y.png', `avatars/${user}/${file}.mp4`]) {
      store.objects.set(path, { body: Buffer.from('private'), type: 'image/png' });
      expect((await getMedia(path)).status, path).toBe(404);
    }
    expect(store.seen).toEqual([]);
  });

  it('serves only images, and closes the read of anything else', async () => {
    store.override = (_, response) => {
      response.writeHead(200, { 'content-length': 100, 'content-type': 'text/html' });
      response.write('<script>');
      return true;
    };
    expect((await getMedia(avatar)).status).toBe(404);
    await vi.waitFor(() => expect(store.cutShort).toBe(1));
  });

  it('closes the read of a HEAD request, whose body nobody takes', async () => {
    store.override = (_, response) => {
      response.writeHead(200, { 'content-length': 100, 'content-type': 'image/webp' });
      response.write('first');
      return true;
    };
    const response = await getMedia(avatar, 'HEAD');
    expect([response.status, response.body, response.headers.get('content-type')]).toEqual([200, null, 'image/webp']);
    await vi.waitFor(() => expect(store.cutShort).toBe(1));
    Object.assign(access, { user: { id: user }, owner: true });
    expect((await getFile({}, '', 'HEAD')).body).toBeNull();
    await vi.waitFor(() => expect(store.cutShort).toBe(2));
  });

  it('tells a missing file from storage that cannot answer', async () => {
    expect((await getMedia(avatar)).status).toBe(404);
    for (const [status, code] of [[403, 'AccessDenied'], [404, 'NoSuchBucket'], [404, null]] as const) {
      store.override = (_, response) => (FakeS3.error(response, status, code), true);
      await unavailable(await getMedia(avatar));
    }
    expect(logged).toContain('HTTP 403, AccessDenied');
  });

  it('is a safe error without its key, for either store, and only after the checks', async () => {
    for (const name of ['S3_SECRET_ACCESS_KEY', 'S3_ACCESS_KEY_ID', 'STORAGE_DRIVER']) {
      const before = process.env[name];
      vi.stubEnv(name, '');
      await unavailable(await getMedia(avatar));
      access.cover = false;
      expect((await getMedia(cover)).status).toBe(404);
      access.cover = true;
      await unavailable(await getMedia(cover));
      vi.stubEnv(name, before);
    }
    vi.stubEnv('STORAGE_DRIVER', undefined);
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', undefined);
    await unavailable(await getMedia(avatar));
    access.cover = false;
    expect((await getMedia(cover)).status).toBe(404);
    expect(store.seen).toEqual([]);
  });
});

it('a body that has already failed can still be let go of', async () => {
  const { storedBody } = await import('@/lib/http/storage');
  const failed = () => new ReadableStream<Uint8Array>({ start: (controller) => controller.error(new Error('failed')) });
  expect(await storedBody(new Request('http://localhost/', { method: 'HEAD' }), failed())).toBeNull();
});

describe('a knowledge file from S3', () => {
  beforeEach(() => void store.objects.set(`knowledge/${user}/${file}/${access.fileName}`, { body: Buffer.from('0123456789'), type: 'application/pdf' }));

  it('is only for a signed-in owner', async () => {
    expect((await getFile()).status).toBe(401);
    access.user = { id: user };
    expect((await getFile()).status).toBe(404);
    expect(store.seen).toEqual([]);
  });

  it('keeps its ranges, caching and download name', async () => {
    Object.assign(access, { user: { id: user }, owner: true });
    const part = await getFile({ range: 'bytes=2-4' });
    expect([part.status, await part.text()]).toEqual([206, '234']);
    expect(Object.fromEntries(part.headers)).toEqual({
      'accept-ranges': 'bytes',
      'cache-control': 'private, no-store',
      'content-disposition': `inline; filename="file"; filename*=UTF-8''${encodeURIComponent('报告 (1).pdf')}`,
      'content-length': '3',
      'content-range': 'bytes 2-4/10',
      'content-security-policy': "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
      'content-type': 'application/pdf',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'SAMEORIGIN',
    });
    const whole = await getFile({}, '?download=1');
    expect([whole.status, await whole.text()]).toEqual([200, '0123456789']);
    expect(whole.headers.get('content-disposition')).toMatch(/^attachment; /);
    const outside = await getFile({ range: 'bytes=10-' });
    expect([outside.status, await outside.text(), outside.headers.get('content-range'), outside.headers.get('cache-control')]).toEqual([416, '', 'bytes */10', 'private, no-store']);
  });

  it('may be framed by this site only when it is a PDF shown inline', async () => {
    const none = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    const framing = (response: Response) => [response.headers.get('x-frame-options'), response.headers.get('content-security-policy')];
    expect(framing(await getFile())).toEqual(['DENY', none]);
    Object.assign(access, { user: { id: user }, owner: true });
    const pdf = await getFile();
    expect([pdf.status, ...framing(pdf)]).toEqual([200, 'SAMEORIGIN', "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"]);
    expect(pdf.headers.get('x-content-type-options')).toBe('nosniff');
    expect(framing(await getFile({}, '?download=1'))).toEqual(['DENY', none]);
    access.fileName = 'talk.mp3';
    store.objects.set(`knowledge/${user}/${file}/talk.mp3`, { body: Buffer.from('0123456789'), type: 'audio/mpeg' });
    expect(framing(await getFile())).toEqual(['DENY', none]);
    access.fileName = 'page.html';
    store.objects.set(`knowledge/${user}/${file}/page.html`, { body: Buffer.from('<p>x</p>'), type: 'text/html' });
    expect(framing(await getFile())).toEqual(['DENY', none]);
    access.fileName = 'gone.pdf';
    expect(framing(await getFile())).toEqual(['DENY', none]);
    vi.stubEnv('CSP_REPORT_ONLY', '1');
    access.fileName = '报告 (1).pdf';
    const reported = await getFile();
    expect(reported.headers.get('content-security-policy')).toBeNull();
    expect(reported.headers.get('content-security-policy-report-only')).toContain("frame-ancestors 'self'");
  });

  it('is a 404 when missing and a safe 503 when storage cannot answer', async () => {
    Object.assign(access, { user: { id: user }, owner: true });
    store.override = (_, response) => (FakeS3.error(response, 403, 'AccessDenied'), true);
    await unavailable(await getFile());
    store.reset();
    expect((await getFile()).status).toBe(404);
  });
});

describe('identity files', () => {
  it('with S3, are audited 60-second links to the app, never to the store', async () => {
    vi.stubEnv('SESSION_SIGNING_SECRET', 'made-up-session-secret-0123456789abcdef');
    expect((await getIdentity()).status).toBe(401);
    access.administrator = { id: user };
    const before = Date.now();
    const body = (await (await getIdentity()).json()) as { files: { document: { url: string; expiresAt: string } } };
    expect(body.files.document.url.startsWith('/api/storage/file?ticket=')).toBe(true);
    expect(Date.parse(body.files.document.expiresAt) - before).toBeLessThanOrEqual(61_000);
    expect(access.audits).toBe(1);
    expect(store.seen).toEqual([]);
  });

  it('that were deleted still say so', async () => {
    Object.assign(access, { administrator: { id: user }, deleted: true });
    expect(await (await getIdentity()).json()).toMatchObject({ deleted: true });
  });

  it('keep their audited 60-second links with Vercel Blob', async () => {
    vi.stubEnv('STORAGE_DRIVER', undefined);
    vi.stubEnv('STORAGE_READ_ONLY', undefined);
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_teststore_secret');
    access.administrator = { id: user };
    const before = Date.now();
    const body = (await (await getIdentity()).json()) as { files: { document: { url: string; expiresAt: string } } };
    expect(body.files.document.url).toBe('https://signed.example.test/');
    expect(Date.parse(body.files.document.expiresAt) - before).toBeLessThanOrEqual(61_000);
    expect(access.audits).toBe(1);
  });
});

const upload = await import('@/app/api/storage/upload/route');
const read = await import('@/app/api/storage/file/route');
const { uploadTicket } = await import('@/lib/infra/blob');
const { signedReadUrl } = await import('@/lib/infra/blob-access');

describe('/api/storage/upload and /api/storage/file with S3', () => {
  const pathname = `avatars/${user}/${file}.png`;
  const put = (url: string, body: string, type: string) =>
    upload.PUT(new NextRequest(`http://localhost${url}`, { method: 'PUT', body, headers: { 'content-type': type, 'content-length': String(Buffer.byteLength(body)) } }));

  beforeEach(() => {
    vi.stubEnv('SESSION_SIGNING_SECRET', 'made-up-session-secret-0123456789abcdef');
    vi.stubEnv('STORAGE_READ_ONLY', 'false');
  });

  it('takes one file of the ticket\'s type and size, once, and refuses anything else', async () => {
    const { uploadUrl } = await uploadTicket(pathname, { contentTypes: ['image/png'], maxBytes: 5 });
    expect((await put(`${uploadUrl}x`, 'abc', 'image/png')).status).toBe(403);
    expect((await put('/api/storage/upload', 'abc', 'image/png')).status).toBe(403);
    expect((await put(uploadUrl!, 'abc', 'text/html')).status).toBe(415);
    expect((await put(uploadUrl!, 'abcdef', 'image/png')).status).toBe(413);
    expect(store.objects.size).toBe(0);
    const done = await put(uploadUrl!, 'abc', 'image/png');
    expect([done.status, await done.json()]).toEqual([200, { pathname }]);
    expect(store.objects.get(pathname)).toEqual({ body: Buffer.from('abc'), type: 'image/png' });
    expect((await put(uploadUrl!, 'xyz', 'image/png')).status).toBe(409);
    expect(store.objects.get(pathname)!.body.toString()).toBe('abc');
  });

  it('serves a signed link until it expires, images only', async () => {
    store.objects.set(pathname, { body: Buffer.from('png'), type: 'image/png' });
    const { url } = await signedReadUrl(pathname, 60);
    const answer = await read.GET(new NextRequest(`http://localhost${url}`));
    expect([answer.status, answer.headers.get('cache-control'), await answer.text()]).toEqual([200, 'private, no-store', 'png']);
    expect((await read.GET(new NextRequest(`http://localhost${url}x`))).status).toBe(404);
    store.objects.set(pathname, { body: Buffer.from('<b>'), type: 'text/html' });
    expect((await read.GET(new NextRequest(`http://localhost${url}`))).status).toBe(404);
  });
});
