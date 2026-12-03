/**
 * An S3 listener on loopback, inside the test process, for the real AWS SDK
 * to talk to. It answers as the S3 documentation says and writes down each
 * request. It does not check signatures, and it proves nothing about any
 * real store.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Seen {
  method: string;
  /** Exactly as sent, still encoded. */
  url: string;
  range: string | null;
  authorization: string;
}

export class FakeS3 {
  readonly objects = new Map<string, { body: Buffer; type?: string }>();
  /** Multipart uploads not yet completed or aborted. */
  readonly uploads = new Map<string, { key: string; type?: string; parts: Map<number, Buffer> }>();
  readonly seen: Seen[] = [];
  /** Connections the store saw close before its answer was complete. */
  cutShort = 0;
  /** Answers instead of the store; `false` lets the store answer. */
  override: ((request: IncomingMessage, response: ServerResponse) => boolean) | null = null;
  #server: Server | null = null;

  async start(): Promise<string> {
    this.#server = createServer((request, response) => this.#answer(request, response));
    await new Promise<void>((resolve) => this.#server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise((resolve) => this.#server?.close(resolve));
  }

  reset(): void {
    this.objects.clear();
    this.uploads.clear();
    this.seen.length = 0;
    this.cutShort = 0;
    this.override = null;
  }

  static error(response: ServerResponse, status: number, code: string | null): void {
    const body = code ? `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>from the store</Message></Error>` : '';
    response.writeHead(status, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body) });
    response.end(body);
  }

  #answer(request: IncomingMessage, response: ServerResponse): void {
    const url = request.url ?? '/';
    this.seen.push({ method: request.method!, url, range: request.headers.range ?? null, authorization: request.headers.authorization ?? '' });
    response.on('close', () => {
      if (!response.writableFinished) this.cutShort += 1;
    });
    if (this.override?.(request, response)) return;
    const [path, query = ''] = url.split('?') as [string, string?];
    const [, bucket, ...rest] = path.split('/');
    if (bucket !== 'test-bucket') return FakeS3.error(response, 404, request.method === 'HEAD' ? null : 'NoSuchBucket');
    const key = rest.map(decodeURIComponent).join('/');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      void this.#change(request, response, key, new URLSearchParams(query));
      return;
    }
    if (!key) return this.#list(new URLSearchParams(query), response);
    const object = this.objects.get(key);
    if (!object) return FakeS3.error(response, 404, request.method === 'HEAD' ? null : 'NoSuchKey');
    const size = object.body.length;
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
    let [start, end] = [0, size - 1];
    if (range) {
      [start, end] = range[1] ? [Number(range[1]), range[2] ? Math.min(Number(range[2]), size - 1) : size - 1] : [Math.max(0, size - Number(range[2])), size - 1];
      if (start >= size) return FakeS3.error(response, 416, 'InvalidRange');
    }
    const body = object.body.subarray(start, end + 1);
    response.writeHead(range ? 206 : 200, {
      ...(object.type ? { 'content-type': object.type } : {}),
      'content-length': body.length,
      ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  /** Writes, deletes and multipart uploads, as S3 answers them. */
  async #change(request: IncomingMessage, response: ServerResponse, key: string, query: URLSearchParams): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const xml = (status: number, text: string) => {
      response.writeHead(status, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(text) });
      response.end(text);
    };
    const type = request.headers['content-type'];
    const uploadId = query.get('uploadId');
    if (request.method === 'POST' && query.has('uploads')) {
      const id = `upload-${this.uploads.size + 1}`;
      this.uploads.set(id, { key, type, parts: new Map() });
      return xml(200, `<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult><Bucket>test-bucket</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (uploadId) {
      const upload = this.uploads.get(uploadId);
      if (!upload) return FakeS3.error(response, 404, 'NoSuchUpload');
      if (request.method === 'PUT') {
        upload.parts.set(Number(query.get('partNumber')), body);
        response.writeHead(200, { etag: `"part-${query.get('partNumber')}"`, 'content-length': 0 });
        return void response.end();
      }
      this.uploads.delete(uploadId);
      if (request.method === 'DELETE') {
        response.writeHead(204);
        return void response.end();
      }
      const parts = [...upload.parts.entries()].sort(([a], [b]) => a - b).map(([, part]) => part);
      this.objects.set(key, { body: Buffer.concat(parts), type: upload.type });
      return xml(200, `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult><Bucket>test-bucket</Bucket><Key>${key}</Key><ETag>"done"</ETag></CompleteMultipartUploadResult>`);
    }
    if (request.method === 'PUT') {
      this.objects.set(key, { body, type });
      response.writeHead(200, { etag: '"object"', 'content-length': 0 });
      return void response.end();
    }
    if (request.method === 'DELETE') {
      this.objects.delete(key);
      response.writeHead(204);
      return void response.end();
    }
    FakeS3.error(response, 405, null);
  }

  #list(query: URLSearchParams, response: ServerResponse): void {
    const prefix = query.get('prefix') ?? '';
    const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const from = Number(query.get('continuation-token') ?? 0);
    const limit = Number(query.get('max-keys') ?? 1000);
    const page = keys.slice(from, from + limit);
    const more = from + limit < keys.length;
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
      `<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + limit}</NextContinuationToken>` : ''}` +
      page.map((key) => `<Contents><Key>${escape(key)}</Key><LastModified>2026-01-02T03:04:05.000Z</LastModified><Size>1</Size></Contents>`).join('') +
      '</ListBucketResult>';
    response.writeHead(200, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body) });
    response.end(body);
  }
}
