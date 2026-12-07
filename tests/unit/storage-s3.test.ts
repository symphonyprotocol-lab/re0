import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { blobSize, deleteBlob, openUploadTicket, readBlob, streamBlob, streamBlobRange, uploadTicket, writeNarration, writeUpload } from '@/lib/infra/blob';
import { blobInfo, deleteBlobs, listByPrefix, openReadTicket, signedReadUrl } from '@/lib/infra/blob-access';
import { byteRange, S3_ANSWER_TIMEOUT_MS, S3_PART_BYTES, S3_STALL_TIMEOUT_MS, S3_UNREAD_TIMEOUT_MS, s3Write, StorageCancelledError, StorageTooLargeError } from '@/lib/infra/s3';
import { StorageConfigError, StorageError, StorageReadOnlyError } from '@/lib/infra/storage-settings';
import { FakeS3 } from '../fixtures/fake-s3';

/* Any use of Vercel's SDK in S3 mode would be a fallback. */
const vercel = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@vercel/blob', async (original) => ({
  ...(await original<typeof import('@vercel/blob')>()),
  ...Object.fromEntries(['get', 'head', 'list', 'put', 'del', 'issueSignedToken', 'presignUrl'].map((name) => [name, async () => void vercel.calls.push(name)])),
}));
vi.mock('@vercel/blob/client', () => ({ generateClientTokenFromReadWriteToken: async () => void vercel.calls.push('token') }));

const ID = 'made-up-id';
const SECRET = 'made-up-secret-value';
const store = new FakeS3();
let endpoint = '';
let folder = '';
const opened: string[] = [];
const realReadFile = fsPromises.readFile;

beforeAll(async () => {
  /* Before the SDK first loads, so it gets this one. */
  fsPromises.readFile = ((path: string, ...rest: unknown[]) => {
    opened.push(String(path));
    return (realReadFile as (...args: unknown[]) => unknown)(path, ...rest);
  }) as typeof fsPromises.readFile;
  syncBuiltinESMExports();
  endpoint = await store.start();
  folder = mkdtempSync(join(tmpdir(), 're0-storage-'));
  writeFileSync(join(folder, 'config'), '[default]\nregion = eu-west-9\nendpoint_url = http://127.0.0.1:1\nmax_attempts = 9\n');
  writeFileSync(join(folder, 'credentials'), '[default]\naws_access_key_id = from-a-file\naws_secret_access_key = from-a-file\n');
});
afterAll(async () => {
  fsPromises.readFile = realReadFile;
  syncBuiltinESMExports();
  await store.stop();
  rmSync(folder, { recursive: true });
});
beforeEach(() => {
  store.reset();
  vercel.calls.length = 0;
  opened.length = 0;
  for (const [name, value] of Object.entries({
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: endpoint,
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'test-bucket',
    S3_ACCESS_KEY_ID: ID,
    S3_SECRET_ACCESS_KEY: SECRET,
    S3_FORCE_PATH_STYLE: 'true',
    S3_ALLOW_HTTP: 'true',
    /* Present and usable, so a fallback would work, and be seen. */
    BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_teststore_secret',
  })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  expect(vercel.calls).toEqual([]);
});

const text = (stream: ReadableStream<Uint8Array> | null) => new Response(stream).text();
const refusal = async (promise: Promise<unknown>): Promise<StorageError> => {
  const error = await promise.then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(StorageError);
  return error as StorageError;
};
const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true), { timeout: 2_000 });

describe('reading', () => {
  it('gives back the exact bytes, size and type', async () => {
    const body = Buffer.from(Array.from({ length: 300_000 }, (_, index) => index % 251));
    store.objects.set('avatars/a/b.png', { body, type: 'image/png' });
    expect(Buffer.from((await readBlob('avatars/a/b.png'))!).equals(body)).toBe(true);
    const streamed = (await streamBlob('avatars/a/b.png'))!;
    expect(streamed.contentType).toBe('image/png');
    expect(Buffer.from(await new Response(streamed.stream).arrayBuffer()).equals(body)).toBe(true);
    expect(await blobSize('avatars/a/b.png')).toBe(300_000);
    expect(await blobInfo('avatars/a/b.png')).toEqual({ size: 300_000, contentType: 'image/png' });
    expect(store.seen.every((request) => request.authorization.includes(`Credential=${ID}/`))).toBe(true);
  });

  it('reads an empty file as empty, not missing', async () => {
    store.objects.set('a/empty', { body: Buffer.alloc(0) });
    expect((await readBlob('a/empty'))!.length).toBe(0);
    expect(await blobSize('a/empty')).toBe(0);
  });

  it('asks for exactly the pathname it was given, whatever its name', async () => {
    const names = ['报告 (1).pdf', '100%.pdf', 'a+b&c=d.pdf', "it's!*~.pdf", ' spaces  inside .pdf', 'café.pdf'.normalize('NFC'), 'café.pdf'.normalize('NFD'), '🧪.pdf', 'Ａ.pdf', 'A.pdf', 'a.pdf', '<&>".pdf'];
    for (const name of names) store.objects.set(`knowledge/u/k/${name}`, { body: Buffer.from(`body of ${name}`) });
    expect(store.objects.size).toBe(names.length);
    for (const name of names) {
      expect(Buffer.from((await readBlob(`knowledge/u/k/${name}`))!).toString(), name).toBe(`body of ${name}`);
      expect(await blobSize(`knowledge/u/k/${name}`), name).toBe(Buffer.byteLength(`body of ${name}`));
    }
    expect(store.seen.find((request) => request.url.includes('100%25.pdf'))).toBeDefined();
    expect((await listByPrefix('knowledge/')).blobs.map((blob) => blob.pathname).sort()).toEqual([...store.objects.keys()].sort());
  });

  it('refuses an unsafe pathname before it contacts the store, without repeating it', async () => {
    for (const pathname of ['a/../hunter2', 'a/%2e%2e/hunter2', '/hunter2', 'a?hunter2']) {
      for (const read of [readBlob, streamBlob, blobSize, blobInfo]) {
        const error = await read(pathname).then(() => null, (reason: Error) => reason);
        expect(error?.message).toBe('unsafe blob pathname');
      }
    }
    expect(store.seen).toEqual([]);
  });

  it('lists every page', async () => {
    for (const name of ['1', '2', '3']) store.objects.set(`kyc/u/${name}`, { body: Buffer.from('x') });
    store.objects.set('other/1', { body: Buffer.from('x') });
    const first = await listByPrefix('kyc/', { limit: 2 });
    expect(first.blobs).toEqual([{ pathname: 'kyc/u/1', uploadedAt: new Date('2026-01-02T03:04:05Z') }, { pathname: 'kyc/u/2', uploadedAt: new Date('2026-01-02T03:04:05Z') }]);
    const second = await listByPrefix('kyc/', { limit: 2, cursor: first.cursor! });
    expect(second.blobs.map((blob) => blob.pathname)).toEqual(['kyc/u/3']);
    expect(second.cursor).toBeNull();
  });

  it('refuses a listing that is cut off or has another prefix', async () => {
    for (const entries of ['<IsTruncated>true</IsTruncated>', '', '<IsTruncated>false</IsTruncated><Contents><Key>other/1</Key><LastModified>2026-01-02T03:04:05.000Z</LastModified></Contents>']) {
      store.override = (_, response) => (response.end(`<ListBucketResult>${entries}</ListBucketResult>`), true);
      await refusal(listByPrefix('kyc/'));
    }
  });
});

describe('ranges', () => {
  const ask = async (range: string | null) => {
    const found = (await streamBlobRange('a/audio', range))!;
    return { status: found.status, body: found.body ? await text(found.body) : null, range: found.headers.get('content-range'), length: found.headers.get('content-length') };
  };
  beforeEach(() => void store.objects.set('a/audio', { body: Buffer.from('0123456789'), type: 'audio/mpeg' }));

  it('answers 200, 206 and 416 as they should be', async () => {
    expect(await ask(null)).toEqual({ status: 200, body: '0123456789', range: null, length: '10' });
    expect(await ask('bytes=2-4')).toEqual({ status: 206, body: '234', range: 'bytes 2-4/10', length: '3' });
    expect(await ask('bytes=7-')).toEqual({ status: 206, body: '789', range: 'bytes 7-9/10', length: '3' });
    expect(await ask('bytes=-2')).toEqual({ status: 206, body: '89', range: 'bytes 8-9/10', length: '2' });
    expect(await ask('bytes=-99')).toMatchObject({ status: 206, body: '0123456789', range: 'bytes 0-9/10' });
    expect(await ask('bytes=8-99999999999999999999999999')).toMatchObject({ status: 206, body: '89' });
    for (const range of ['bytes=10-', 'bytes=10-20', 'bytes=-0', 'bytes=99999999999999999999999999-']) {
      expect(await ask(range), range).toEqual({ status: 416, body: null, range: 'bytes */10', length: null });
    }
    /* Never sent: a store may answer it with the whole file. */
    expect(store.seen.some((request) => request.range === 'bytes=-0')).toBe(false);
    const whole = (await streamBlobRange('a/audio', null))!;
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(whole.headers.get('content-type')).toBe('audio/mpeg');
    await whole.body!.cancel();
  });

  it('ignores what is not one valid range, and never sends it on', async () => {
    for (const range of ['bytes=-', 'bytes=5-2', 'bytes=0-1,3-4', 'items=0-1', 'bytes=a-b', 'bytes=0-1\r\nx: y', '']) {
      expect(byteRange(range), range).toBeNull();
      expect((await ask(range)).status, range).toBe(200);
    }
    expect(store.seen.every((request) => request.range === null)).toBe(true);
  });

  it('takes the whole file when the store ignores the range', async () => {
    store.override = (_, response) => (response.writeHead(200, { 'content-length': 10 }).end('0123456789'), true);
    expect(await ask('bytes=2-4')).toMatchObject({ status: 200, body: '0123456789', range: null });
  });

  it('refuses a part that is not the one asked for', async () => {
    for (const headers of [{ 'content-range': 'bytes 0-2/10' }, { 'content-range': 'bytes 2-5/10' }, { 'content-range': 'nonsense' }, {}] as Record<string, string>[]) {
      store.override = (_, response) => (response.writeHead(206, { 'content-length': 3, ...headers }).end('012'), true);
      await refusal(streamBlobRange('a/audio', 'bytes=2-4'));
    }
    store.override = (_, response) => (response.writeHead(206, { 'content-length': 3, 'content-range': 'bytes 0-2/10' }).end('012'), true);
    await refusal(streamBlobRange('a/audio', null));
    await refusal(readBlob('a/audio'));
  });

  it('stays missing for a missing file', async () => {
    for (const range of [null, 'bytes=0-1', 'bytes=-0']) expect(await streamBlobRange('a/none', range)).toBeNull();
  });
});

describe('missing files and errors', () => {
  const reads: [string, () => Promise<unknown>][] = [
    ['readBlob', () => readBlob('kyc/owner-id/secret-name.png')],
    ['streamBlob', () => streamBlob('kyc/owner-id/secret-name.png')],
    ['streamBlobRange', () => streamBlobRange('kyc/owner-id/secret-name.png', 'bytes=0-1')],
    ['blobSize', () => blobSize('kyc/owner-id/secret-name.png')],
    ['blobInfo', () => blobInfo('kyc/owner-id/secret-name.png')],
  ];
  const safe = (error: unknown) => {
    const seen = `${(error as Error).stack} ${JSON.stringify(error, Object.getOwnPropertyNames(error))}`;
    for (const part of [ID, SECRET, 'owner-id', 'secret-name', endpoint, 'Signature=', 'from the store']) expect(seen).not.toContain(part);
    expect((error as Error).cause).toBeUndefined();
  };

  it('are null only when the store says the key is missing', async () => {
    for (const [name, read] of reads) expect(await read(), name).toBeNull();
  });

  it('are errors for a missing bucket, a bare 404, a refusal, a redirect or a failure', async () => {
    const answers: [number, string | null][] = [[404, 'NoSuchBucket'], [404, null], [404, 'SomethingElse'], [403, 'AccessDenied'], [403, 'SignatureDoesNotMatch'], [301, 'PermanentRedirect'], [400, 'KeyTooLongError'], [500, 'InternalError'], [503, 'SlowDown']];
    for (const [status, code] of answers) {
      store.override = (request, response) => (FakeS3.error(response, status, request.method === 'HEAD' ? null : code), true);
      for (const [name, read] of reads) {
        const error = await refusal(read());
        expect(error.message, `${name} ${status} ${code}`).toContain(`HTTP ${status}`);
        safe(error);
      }
    }
  }, 30_000);

  it('are errors for an HTML 404 and for an answer that names its own code', async () => {
    store.override = (_, response) => (response.writeHead(404, { 'content-type': 'text/html' }).end('<html><body>not here</body></html>'), true);
    for (const [, read] of reads) safe(await refusal(read()));
    store.override = (_, response) => (FakeS3.error(response, 403, `${SECRET}owner-id`), true);
    for (const [, read] of reads) safe(await refusal(read()));
  });

  it('are errors when nothing answers', async () => {
    vi.stubEnv('S3_ENDPOINT', 'http://127.0.0.1:1');
    for (const [, read] of reads) safe(await refusal(read()));
  }, 30_000);

  it('are errors without a length, or with more or fewer bytes than announced', async () => {
    store.override = (_, response) => (response.writeHead(200, { 'transfer-encoding': 'chunked' }).end('abc'), true);
    expect((await refusal(readBlob('a/b'))).message).toContain('no valid length');
    store.override = (_, response) => {
      response.writeHead(200, { 'content-length': 10 });
      response.write('abc', () => response.destroy());
      return true;
    };
    safe(await refusal(readBlob('kyc/owner-id/secret-name.png')));
  });

  it('stop before the store when a setting is wrong, and never use the other one', async () => {
    for (const [name, value] of [['S3_BUCKET', ''], ['S3_SECRET_ACCESS_KEY', ''], ['S3_ALLOW_HTTP', 'false'], ['STORAGE_DRIVER', ''], ['STORAGE_DRIVER', 'S3']] as const) {
      const before = process.env[name];
      vi.stubEnv(name, value);
      for (const [, read] of [...reads, ['list', () => listByPrefix('kyc/')] as const]) expect(await refusal(read())).toBeInstanceOf(StorageConfigError);
      vi.stubEnv(name, before);
    }
    expect(store.seen).toEqual([]);
  });
});

describe('where the settings come from', () => {
  it('never AWS_* variables or files', async () => {
    for (const [name, value] of Object.entries({
      AWS_CONFIG_FILE: join(folder, 'config'),
      AWS_SHARED_CREDENTIALS_FILE: join(folder, 'credentials'),
      AWS_SDK_LOAD_CONFIG: '1',
      AWS_ACCESS_KEY_ID: 'from-aws-variables',
      AWS_SECRET_ACCESS_KEY: 'from-aws-variables',
      AWS_SESSION_TOKEN: 'from-aws-variables',
      AWS_REGION: 'eu-west-9',
      AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
      AWS_ENDPOINT_URL_S3: 'http://127.0.0.1:1',
      AWS_USE_FIPS_ENDPOINT: 'true',
      AWS_USE_DUALSTACK_ENDPOINT: 'true',
      AWS_MAX_ATTEMPTS: 'not a number',
      AWS_RETRY_MODE: 'nonsense',
      AWS_DEFAULTS_MODE: 'nonsense',
      AWS_REQUEST_CHECKSUM_CALCULATION: 'nonsense',
      AWS_RESPONSE_CHECKSUM_VALIDATION: 'nonsense',
    })) vi.stubEnv(name, value);
    /* A new client: the settings differ from the ones used so far. */
    vi.stubEnv('S3_ACCESS_KEY_ID', 'made-up-id-2');
    store.objects.set('a/b', { body: Buffer.from('x') });
    expect((await readBlob('a/b'))!.length).toBe(1);
    expect(await blobSize('a/b')).toBe(1);
    expect((await listByPrefix('a/')).blobs.length).toBe(1);
    expect(store.seen.length).toBe(3);
    for (const { authorization } of store.seen) {
      expect(authorization).toContain('Credential=made-up-id-2/');
      expect(authorization).toContain('/us-east-1/s3/aws4_request');
    }
    expect(opened.filter((path) => path.startsWith(folder) || path.includes('.aws'))).toEqual([]);

    /* Again with the files alone: a variable that is set would keep the SDK from looking in them. */
    for (const name of Object.keys(process.env).filter((key) => key.startsWith('AWS_') && !key.endsWith('_FILE'))) vi.stubEnv(name, undefined);
    vi.stubEnv('S3_ACCESS_KEY_ID', 'made-up-id-3');
    expect((await readBlob('a/b'))!.length).toBe(1);
    expect(store.seen.at(-1)!.authorization).toContain('Credential=made-up-id-3/');
    expect(opened.filter((path) => path.startsWith(folder) || path.includes('.aws'))).toEqual([]);

    /* The check above can see such a read: a client left to itself makes one. */
    const { S3Client } = await import('@aws-sdk/client-s3');
    expect(await new S3Client({}).config.region()).toBe('eu-west-9');
    expect(opened.filter((path) => path.startsWith(folder)).length).toBeGreaterThan(0);
  });
});

describe('ending a read', () => {
  /** Sends the headers and the first bytes, then nothing. */
  const stall = () => {
    store.override = (_, response) => {
      response.writeHead(200, { 'content-length': 100, 'content-type': 'image/png' });
      response.write('first');
      return true;
    };
  };

  it('closes the connection when the reader cancels', async () => {
    stall();
    const { stream } = (await streamBlob('a/b'))!;
    const reader = stream.getReader();
    await reader.read();
    expect(store.cutShort).toBe(0);
    await reader.cancel();
    await until(() => store.cutShort === 1);
  });

  it('closes it when the caller aborts, before the answer or during the body', async () => {
    store.override = () => true;
    const early = new AbortController();
    const pending = refusal(streamBlob('a/b', early.signal));
    await until(() => store.seen.length === 1);
    early.abort();
    expect(await pending).toBeInstanceOf(StorageCancelledError);
    await until(() => store.cutShort === 1);

    stall();
    const late = new AbortController();
    const { body } = (await streamBlobRange('a/b', null, late.signal))!;
    const reader = body!.getReader();
    await reader.read();
    const next = refusal(reader.read());
    late.abort();
    expect(await next).toBeInstanceOf(StorageCancelledError);
    await until(() => store.cutShort === 2);
  });

  it('does not start when the caller has already gone', async () => {
    expect(await refusal(streamBlob('a/b', AbortSignal.abort()))).toBeInstanceOf(StorageCancelledError);
    expect(store.seen).toEqual([]);
  });

  /* Only this module's limits run on the pretend clock. The SDK keeps the real one, so it cannot be what ends these reads. */
  const pretend = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  it('gives up when no answer comes', async () => {
    store.objects.set('a/warm', { body: Buffer.from('x') });
    await readBlob('a/warm');
    store.override = () => true;
    pretend();
    const pending = refusal(streamBlob('a/b'));
    await vi.waitFor(() => expect(store.seen.length).toBe(2), { timeout: 2_000 });
    await vi.advanceTimersByTimeAsync(S3_ANSWER_TIMEOUT_MS);
    expect((await pending).message).toBe('storage read failed (timed out)');
  });

  it('gives up when the store stops sending, or nothing reads', async () => {
    stall();
    pretend();
    const stalled = (await streamBlob('a/b'))!.stream.getReader();
    await stalled.read();
    const next = refusal(stalled.read());
    await vi.advanceTimersByTimeAsync(S3_STALL_TIMEOUT_MS);
    expect((await next).message).toContain('stopped sending');

    const unread = (await streamBlob('a/b'))!.stream.getReader();
    await vi.advanceTimersByTimeAsync(S3_UNREAD_TIMEOUT_MS);
    expect((await refusal(unread.read())).message).toContain('not read in time');
    vi.useRealTimers();
    await until(() => store.cutShort === 2);
  });

  it('does not cut off a slow download when the time for an answer is over', async () => {
    let more!: () => void;
    store.override = (_, response) => {
      response.writeHead(200, { 'content-length': 10 });
      response.write('01234');
      more = () => response.end('56789');
      return true;
    };
    pretend();
    const reader = (await streamBlob('a/b'))!.stream.getReader();
    expect(Buffer.from((await reader.read()).value!).toString()).toBe('01234');
    /* Longer than the answer may take, shorter than a pause may. */
    await vi.advanceTimersByTimeAsync(S3_ANSWER_TIMEOUT_MS + 5_000);
    more();
    expect(Buffer.from((await reader.read()).value!).toString()).toBe('56789');
    expect((await reader.read()).done).toBe(true);
  });
});

describe('changes', () => {
  const changes: [string, () => Promise<unknown>][] = [
    ['uploadTicket', () => uploadTicket('a/b', { contentTypes: ['image/png'], maxBytes: 1 })],
    ['writeNarration', () => writeNarration('a/b', Buffer.from('x'))],
    ['deleteBlob', () => deleteBlob('a/b')],
    ['deleteBlobs', () => deleteBlobs(['a/b'])],
    ['deleteBlobs of nothing', () => deleteBlobs([])],
  ];

  it('are refused before the store when read-only', async () => {
    vi.stubEnv('STORAGE_READ_ONLY', 'true');
    for (const [name, change] of changes) expect(await refusal(change()), name).toBeInstanceOf(StorageReadOnlyError);
    expect(store.seen).toEqual([]);
  });

  it('write, replace and delete files, and never call Vercel', async () => {
    await writeNarration('video-narration/a.wav', Buffer.from('RIFF'));
    expect(store.objects.get('video-narration/a.wav')).toEqual({ body: Buffer.from('RIFF'), type: 'audio/wav' });
    await writeNarration('video-narration/a.wav', Buffer.from('RIFF2'));
    expect(store.objects.get('video-narration/a.wav')!.body.toString()).toBe('RIFF2');
    store.objects.set('b/c', { body: Buffer.from('x') });
    await deleteBlob('video-narration/a.wav');
    await deleteBlobs(['b/c', 'b/already-gone']);
    expect([...store.objects.keys()]).toEqual([]);
    expect(store.seen.every(({ authorization }) => authorization.includes(`Credential=${ID}/`))).toBe(true);
    expect(vercel.calls).toEqual([]);
  });

  it('send a large file in parts, and give up the upload when it is too large', async () => {
    const big = Buffer.alloc(S3_PART_BYTES * 2 + 5, 7);
    expect(await s3Write('a/big', new Blob([big]).stream(), { contentType: 'audio/mpeg' })).toBe(big.length);
    expect(store.objects.get('a/big')!.body.equals(big)).toBe(true);
    expect(store.objects.get('a/big')!.type).toBe('audio/mpeg');
    expect(store.seen.filter(({ method, url }) => method === 'PUT' && url.includes('partNumber=')).length).toBe(3);
    await expect(s3Write('a/too-big', new Blob([big]).stream(), { contentType: 'audio/mpeg', maxBytes: S3_PART_BYTES + 1 })).rejects.toBeInstanceOf(StorageTooLargeError);
    await expect(s3Write('a/too-big-small', new Uint8Array(10), { contentType: 'audio/mpeg', maxBytes: 9 })).rejects.toBeInstanceOf(StorageTooLargeError);
    expect(store.objects.has('a/too-big')).toBe(false);
    expect(store.objects.has('a/too-big-small')).toBe(false);
    expect(store.uploads.size).toBe(0);
  });

  it('give browsers a ticket to the app, which writes once, the allowed type only, and never over a file', async () => {
    vi.stubEnv('SESSION_SIGNING_SECRET', 'made-up-session-secret-0123456789abcdef');
    const ticket = await uploadTicket('avatars/u/a.png', { contentTypes: ['image/png'], maxBytes: 4 });
    expect(ticket.uploadUrl).toBe(`/api/storage/upload?ticket=${encodeURIComponent(ticket.token)}`);
    expect(store.seen).toEqual([]);
    const grant = (await openUploadTicket(ticket.token))!;
    expect(grant).toMatchObject({ pathname: 'avatars/u/a.png', contentTypes: ['image/png'], maxBytes: 4 });
    expect(await openUploadTicket(`${ticket.token}x`)).toBeNull();
    expect(await openUploadTicket(ticket.token, Date.now() + 16 * 60_000)).toBeNull();
    expect(await writeUpload(grant, new Blob(['abc']).stream(), 'image/png')).toBe(true);
    expect(store.objects.get('avatars/u/a.png')).toEqual({ body: Buffer.from('abc'), type: 'image/png' });
    expect(await writeUpload(grant, new Blob(['def']).stream(), 'image/png')).toBe(false);
    expect(store.objects.get('avatars/u/a.png')!.body.toString()).toBe('abc');
  });
  it('are refused with Vercel Blob too when read-only, while reads are not', async () => {
    vi.stubEnv('STORAGE_DRIVER', undefined);
    vi.stubEnv('STORAGE_READ_ONLY', 'true');
    for (const [name, change] of changes) expect(await refusal(change()), name).toBeInstanceOf(StorageReadOnlyError);
    expect(vercel.calls).toEqual([]);
    await streamBlob('a/b').catch(() => undefined);
    expect(vercel.calls.splice(0)).toEqual(['get']);
    expect(store.seen).toEqual([]);
  });

  it('include signed links, which go to the app and never to the bucket', async () => {
    vi.stubEnv('SESSION_SIGNING_SECRET', 'made-up-session-secret-0123456789abcdef');
    const { url, expiresAt } = await signedReadUrl('kyc/u/a.png', 60);
    expect(url.startsWith('/api/storage/file?ticket=')).toBe(true);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    const token = decodeURIComponent(url.slice(url.indexOf('=') + 1));
    expect(await openReadTicket(token)).toBe('kyc/u/a.png');
    expect(await openReadTicket(token, Date.now() + 61_000)).toBeNull();
    expect(await openReadTicket(null)).toBeNull();
    expect(store.seen).toEqual([]);
  });

  it('reads still work when read-only', async () => {
    vi.stubEnv('STORAGE_READ_ONLY', 'true');
    store.objects.set('a/b', { body: Buffer.from('x') });
    expect((await readBlob('a/b'))!.length).toBe(1);
    expect((await listByPrefix('a/')).blobs.length).toBe(1);
  });
});
