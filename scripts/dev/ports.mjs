/* Whether something on this computer uses a port. It only looks. */
import net from 'node:net';

const answers = (port, host) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1_000, () => done(true));
    socket.on('connect', () => done(true));
    socket.on('error', (error) => done(!['ECONNREFUSED', 'EADDRNOTAVAIL', 'EAFNOSUPPORT', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code)));
  });

const taken = (port, host) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.on('error', (error) => resolve(!['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)));
    server.listen({ port, host }, () => server.close(() => resolve(false)));
  });

/** Both: a server on all addresses lets another one take 127.0.0.1 on macOS. */
export async function portBusy(port) {
  for (const host of ['127.0.0.1', '::1']) {
    if ((await answers(port, host)) || (await taken(port, host))) return true;
  }
  return false;
}
