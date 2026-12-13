/**
 * How the app stops (deploy/rollout.sh). On SIGTERM Next's server closes its
 * port and waits for its connections to end, but Node goes on answering new
 * requests on the connections Caddy keeps open: under steady traffic the old
 * app would never empty, and Docker would kill it after 17 minutes, open
 * answers included. So, from SIGTERM on:
 *
 * - every answer not yet begun says `Connection: close`, and its connection
 *   ends once it is sent. Caddy then opens a new one, to an app that is
 *   still listening;
 * - an idle connection is left for Caddy to close (after `keepalive`, 60
 *   seconds, in caddy/common.caddy). Closed from this side, it could cross a
 *   request Caddy has just sent on it, which would fail.
 *
 * The server exits once its last connection has ended.
 */
import http from 'node:http';

/** Call before the server is made: it watches every server made through `http.createServer`. */
export function drainOnStop({ module = http, signals = process } = {}) {
  const servers = [];
  let stopping = false;
  const create = module.createServer;
  module.createServer = function createServer(...args) {
    const server = create.apply(this, args);
    const open = new Set();
    /* Before Next's own listener, so it is set before anything is sent. */
    server.prependListener('request', (request, response) => {
      if (stopping) {
        response.setHeader('connection', 'close');
        return;
      }
      open.add(response);
      response.once('close', () => open.delete(response));
    });
    servers.push({ server, open });
    return server;
  };
  /* Registered before Next's handler, so this runs first. */
  signals.once('SIGTERM', () => {
    stopping = true;
    for (const { server, open } of servers) {
      for (const response of open) if (!response.headersSent) response.setHeader('connection', 'close');
      open.clear();
      server.closeIdleConnections = () => {};
    }
  });
}
