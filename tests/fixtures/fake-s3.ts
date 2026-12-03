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
