/**
 * STORAGE_DRIVER=s3 against a real RustFS, the store the server runs: the
 * local `re0-dev-storage` (docker-compose.yml), or the one CI starts. The unit
 * tests (tests/unit/storage-s3.test.ts) check the same code against a fake.
 *
 * Only the tests' bucket and account (`scripts/dev-storage.sh setup`), never
 * re0-files: that account can reach nothing else, which the last test checks.
 * Each run writes under a prefix of its own and deletes it at the end.
 *
 * Runs when TEST_S3_ENDPOINT, TEST_S3_BUCKET, TEST_S3_ACCESS_KEY_ID and
 * TEST_S3_SECRET_ACCESS_KEY are set; re0-dev's test runner and CI set them.
 */
import { uniqueName } from './setup';
import { createHash, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { blobSize, deleteBlob, openUploadTicket, readBlob, streamBlob, streamBlobRange, uploadTicket, writeNarration, writeUpload } from '@/lib/infra/blob';
import { blobInfo, deleteBlobs, listByPrefix } from '@/lib/infra/blob-access';
import { S3_PART_BYTES, s3Write, StorageTooLargeError } from '@/lib/infra/s3';
import { StorageError } from '@/lib/infra/storage-settings';

const settings = {
  endpoint: process.env.TEST_S3_ENDPOINT,
  bucket: process.env.TEST_S3_BUCKET,
  accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY,
};
const configured = Object.values(settings).every(Boolean);

/* Letters only after the prefix (setup.ts), so every pathname here is one the app accepts. */
const PREFIX = `${uniqueName('s3-tests')}/`;
const written = new Set<string>();
const at = (name: string) => {
  written.add(PREFIX + name);
  return PREFIX + name;
};

const env = (bucket = settings.bucket!) => ({
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: settings.endpoint!,
  S3_ALLOW_HTTP: 'true',
  S3_REGION: 'us-east-1',
  S3_BUCKET: bucket,
  S3_FORCE_PATH_STYLE: 'true',
  S3_ACCESS_KEY_ID: settings.accessKeyId!,
  S3_SECRET_ACCESS_KEY: settings.secretAccessKey!,
});

/** The bytes 0..250 over and over: no part of a file looks like another part at the same length. */
const bytes = (length: number): Uint8Array<ArrayBuffer> => Uint8Array.from({ length }, (_, index) => index % 251);
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const streamOf = (data: Uint8Array, chunk = 1024 * 1024) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (let start = 0; start < data.length; start += chunk) controller.enqueue(data.slice(start, start + chunk));
      controller.close();
    },
  });

/** What the store itself has, by a client of the test's own, as the app's account sees it. */
async function store() {
  const sdk = await import('@aws-sdk/client-s3');
  const client = new sdk.S3Client({
    endpoint: settings.endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: settings.accessKeyId!, secretAccessKey: settings.secretAccessKey! },
  });
  return { sdk, client };
}

describe.skipIf(!configured)('the S3 driver against RustFS', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(env())) vi.stubEnv(name, value);
    return () => vi.unstubAllEnvs();
  });

  afterAll(async () => {
    if (!configured) return;
    for (const [name, value] of Object.entries(env())) vi.stubEnv(name, value);
    try {
      const left = (await listByPrefix(PREFIX, { limit: 1000 })).blobs.map((blob) => blob.pathname);
      await deleteBlobs([...new Set([...written, ...left])]);
      expect((await listByPrefix(PREFIX)).blobs).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('writes, describes, reads, lists and deletes a file', async () => {
    const pathname = at('one/file.bin');
    const data = bytes(300_000);
    await s3Write(pathname, data, { contentType: 'application/octet-stream' });

    expect(await blobSize(pathname)).toBe(data.length);
    expect(await blobInfo(pathname)).toEqual({ size: data.length, contentType: 'application/octet-stream' });
    expect(digest(await readBlob(pathname) as Uint8Array)).toBe(digest(data));
    const streamed = await streamBlob(pathname);
    expect(streamed?.contentType).toBe('application/octet-stream');
    expect(digest(new Uint8Array(await new Response(streamed!.stream).arrayBuffer()))).toBe(digest(data));

    const listed = await listByPrefix(`${PREFIX}one/`);
    expect(listed.blobs.map((blob) => blob.pathname)).toEqual([pathname]);
    expect(listed.blobs[0]!.uploadedAt).toBeInstanceOf(Date);
    expect(listed.cursor).toBeNull();

    await deleteBlob(pathname);
    expect(await readBlob(pathname)).toBeNull();
    expect(await blobSize(pathname)).toBeNull();
    /* Deleting what is gone is not an error. */
    await deleteBlobs([pathname]);
  });

  it('answers a missing file with null, not an error', async () => {
    const pathname = at('never/written.png');
    expect(await readBlob(pathname)).toBeNull();
    expect(await streamBlob(pathname)).toBeNull();
    expect(await blobInfo(pathname)).toBeNull();
    expect(await streamBlobRange(pathname, 'bytes=0-1')).toBeNull();
  });

  it('pages through a listing', async () => {
    const names = ['a', 'b', 'c', 'd', 'e'].map((name) => at(`page/${name}.txt`));
    for (const name of names) await s3Write(name, new TextEncoder().encode(name), { contentType: 'text/plain' });
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listByPrefix(`${PREFIX}page/`, { cursor, limit: 2 });
      expect(page.blobs.length).toBeLessThanOrEqual(2);
      seen.push(...page.blobs.map((blob) => blob.pathname));
      cursor = page.cursor ?? undefined;
    } while (cursor);
    expect(seen.sort()).toEqual(names);
    await deleteBlobs(names);
    expect((await listByPrefix(`${PREFIX}page/`)).blobs).toEqual([]);
  });

  it('serves byte ranges as audio seeking asks for them', async () => {
    const pathname = at('narration/clip.wav');
    const data = Buffer.from(bytes(10_000));
    await writeNarration(pathname, data);

    const part = await streamBlobRange(pathname, 'bytes=100-199');
    expect(part?.status).toBe(206);
    expect(part?.headers.get('content-range')).toBe(`bytes 100-199/${data.length}`);
    expect(part?.headers.get('content-type')).toBe('audio/wav');
    expect(Buffer.from(await new Response(part!.body).arrayBuffer())).toEqual(data.subarray(100, 200));

    const tail = await streamBlobRange(pathname, 'bytes=-10');
    expect(tail?.status).toBe(206);
    expect(Buffer.from(await new Response(tail!.body).arrayBuffer())).toEqual(data.subarray(data.length - 10));

    const whole = await streamBlobRange(pathname, null);
    expect(whole?.status).toBe(200);
    expect(whole?.headers.get('content-length')).toBe(String(data.length));
    await new Response(whole!.body).arrayBuffer();

    const past = await streamBlobRange(pathname, `bytes=${data.length + 5}-`);
    expect(past).toMatchObject({ body: null, status: 416 });
    expect(past?.headers.get('content-range')).toBe(`bytes */${data.length}`);
  });

  it('writes a file larger than one part in several, and reads every byte back', async () => {
    const pathname = at('large/file.bin');
    const data = bytes(2 * S3_PART_BYTES + 12_345);
    await s3Write(pathname, streamOf(data), { contentType: 'application/octet-stream', maxBytes: data.length });
    expect(await blobSize(pathname)).toBe(data.length);
    expect(digest(await readBlob(pathname) as Uint8Array)).toBe(digest(data));
  });

  it('refuses a body over its limit, keeps nothing and leaves no upload open', async () => {
    const pathname = at('large/too-big.bin');
    const data = bytes(S3_PART_BYTES + 1024);
    await expect(s3Write(pathname, streamOf(data), { contentType: 'application/octet-stream', maxBytes: S3_PART_BYTES + 1 })).rejects.toBeInstanceOf(StorageTooLargeError);
    expect(await blobSize(pathname)).toBeNull();

    const { sdk, client } = await store();
    try {
      const open = await client.send(new sdk.ListMultipartUploadsCommand({ Bucket: settings.bucket, Prefix: pathname }));
      expect(open.Uploads ?? []).toEqual([]);
    } finally {
      client.destroy();
    }
  });

  it('takes a browser upload through the app, never over a file already there, and serves it from /media', async () => {
    const { PUT } = await import('@/app/api/storage/upload/route');
    const media = await import('@/app/media/[...path]/route');
    /* Avatars have one exact shape (lib/domain/ree.ts), so this one is outside the run's prefix: it is deleted by name. */
    const pathname = `avatars/${randomUUID()}/${randomUUID()}.webp`;
    written.add(pathname);
    const image = bytes(4096);

    const ticket = await uploadTicket(pathname, { contentTypes: ['image/webp'], maxBytes: 1024 * 1024 });
    expect(ticket.uploadUrl).toMatch(/^\/api\/storage\/upload\?ticket=/);
    const put = (body: Uint8Array<ArrayBuffer>) =>
      PUT(new NextRequest(`http://localhost${ticket.uploadUrl}`, { method: 'PUT', body, headers: { 'content-type': 'image/webp', 'content-length': String(body.length) } }));

    const first = await put(image);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ pathname });
    const again = await put(bytes(10));
    expect(again.status).toBe(409);

    const served = await media.GET(new NextRequest(`http://localhost/media/${pathname}`), { params: Promise.resolve({ path: pathname.split('/') }) });
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/webp');
    expect(digest(new Uint8Array(await served.arrayBuffer()))).toBe(digest(image));

    /* The ticket itself, opened as the route opens it. */
    const grant = await openUploadTicket(new URL(ticket.uploadUrl!, 'http://localhost').searchParams.get('ticket'));
    expect(grant?.pathname).toBe(pathname);
    expect(await writeUpload(grant!, streamOf(bytes(10)), 'image/webp')).toBe(false);
    expect(await blobSize(pathname)).toBe(image.length);

    const missing = `avatars/${randomUUID()}/${randomUUID()}.webp`;
    const notThere = await media.GET(new NextRequest(`http://localhost/media/${missing}`), { params: Promise.resolve({ path: missing.split('/') }) });
    expect(notThere.status).toBe(404);
  });

  it('cannot reach the app\'s bucket with the tests\' account', async () => {
    for (const [name, value] of Object.entries(env('re0-files'))) vi.stubEnv(name, value);
    const error = await blobInfo(`${PREFIX}anything.png`).then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(StorageError);
    expect(String((error as Error).message)).toMatch(/HTTP 403|AccessDenied/);
    const listing = await listByPrefix('').then(() => null, (reason: unknown) => reason);
    expect(listing).toBeInstanceOf(StorageError);
  });
});
