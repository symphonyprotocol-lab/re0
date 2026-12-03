/**
 * A Postgres in memory, for tests of where a pool connects: no network, no
 * database. Neon's driver reaches it through a stand-in WebSocket and `pg`
 * through a stand-in socket, so both real drivers run as they are. It signs
 * anyone in, answers every simple query with no rows, and writes down each
 * connection: what it went to, and the database it asked for.
 */
import { Buffer } from 'node:buffer';
import net from 'node:net';
import { Duplex } from 'node:stream';
import { vi } from 'vitest';

export interface Connection {
  /** The WebSocket's URL, or `tcp:host:port`. */
  to: string;
  database: string;
}

const message = (type: string, body: Buffer = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type, 0, 'latin1');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const int32 = (value: number) => {
  const out = Buffer.alloc(4);
  out.writeInt32BE(value);
  return out;
};

export class FakePostgres {
  readonly connections: Connection[] = [];
  readonly queries: string[] = [];
  private holding: { text: string; reached: () => void; released: Promise<void> } | undefined;

  /** The next query that contains `text` gets its answer only after `release`; `reached` resolves once it has been asked. */
  hold(text: string): { reached: Promise<void>; release: () => void } {
    let release!: () => void;
    let reachedIt!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (reachedIt = resolve));
    this.holding = { text, reached: reachedIt, released };
    return { reached, release };
  }

  /** One connection: takes the client's bytes, and sends the answers through `reply`. */
  open(to: string, send: (bytes: Buffer) => void): (bytes: Uint8Array) => void {
    /* Later, as from a network: a driver may still be setting up when it sends. */
    const reply = (bytes: Buffer) => void setImmediate(() => send(bytes));
    let waiting = Buffer.alloc(0);
    let started = false;
    let inTransaction = false;
    const ready = () => message('Z', Buffer.from(inTransaction ? 'T' : 'I'));
    const answer = async (text: string) => {
      this.queries.push(text);
      if (this.holding && text.includes(this.holding.text)) {
        const { reached, released } = this.holding;
        this.holding = undefined;
        reached();
        await released;
      }
      if (/^\s*begin/i.test(text)) inTransaction = true;
      if (/^\s*(commit|rollback)\s*$/i.test(text)) inTransaction = false;
      reply(Buffer.concat([message('C', Buffer.from('SELECT 0\0')), ready()]));
    };
    return (bytes) => {
      waiting = Buffer.concat([waiting, bytes]);
      for (;;) {
        const head = started ? 1 : 0;
        if (waiting.length < head + 4) return;
        const length = waiting.readInt32BE(head);
        if (waiting.length < head + length) return;
        const type = started ? String.fromCharCode(waiting[0]!) : 'startup';
        const body = waiting.subarray(head + 4, head + length);
        waiting = waiting.subarray(head + length);
        if (type === 'startup') {
          started = true;
          const parts = body.subarray(4).toString('utf8').split('\0');
          this.connections.push({ to, database: parts[parts.indexOf('database') + 1] ?? '' });
          reply(Buffer.concat([message('R', int32(0)), ready()]));
        } else if (type === 'Q') {
          void answer(body.subarray(0, -1).toString('utf8'));
        }
        /* A password sent ahead, or goodbye: nothing to answer. */
      }
    };
  }

  /** Puts this in place of both drivers' networks, until `vi.unstubAllGlobals` and `vi.restoreAllMocks`. */
  install(): void {
    const open = this.open.bind(this);
    vi.stubGlobal(
      'WebSocket',
      class extends EventTarget {
        binaryType = 'arraybuffer';
        readyState = 0;
        private receive: ((bytes: Uint8Array) => void) | undefined;
        constructor(url: string | URL) {
          super();
          this.receive = open(String(url), (bytes) => {
            if (this.readyState !== 1) return;
            this.dispatchEvent(new MessageEvent('message', { data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }));
          });
          setImmediate(() => {
            this.readyState = 1;
            this.dispatchEvent(new Event('open'));
          });
        }
        send(data: ArrayBuffer | Uint8Array) {
          this.receive?.(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
        }
        close() {
          if (this.readyState === 3) return;
          this.readyState = 3;
          setImmediate(() => this.dispatchEvent(new Event('close')));
        }
      },
    );
    /* Not an arrow function: `pg` calls it with `new`. */
    vi.spyOn(net, 'Socket').mockImplementation(function () {
      let receive: ((bytes: Uint8Array) => void) | undefined;
      const socket = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, done) {
          receive?.(chunk);
          done();
        },
        final(done) {
          socket.push(null);
          done();
        },
      });
      return Object.assign(socket, {
        connect(port: number, host: string) {
          receive = open(`tcp:${host}:${port}`, (bytes) => socket.push(bytes));
          setImmediate(() => socket.emit('connect'));
          return socket;
        },
        setNoDelay: () => socket,
        setKeepAlive: () => socket,
        ref: () => socket,
        unref: () => socket,
      }) as unknown as net.Socket;
    } as never);
  }
}
