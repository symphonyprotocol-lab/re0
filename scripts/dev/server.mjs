/*
 * That the database which answers on 127.0.0.1:5432 is the one in the local
 * container, and that both local containers are as docker-compose.yml makes
 * them. It only reads: `docker context inspect`, `docker inspect` and
 * read-only queries with `docker exec`. (db:migrate's backup uses `exec` too,
 * in migrate.mjs.) It never makes, starts or stops a container.
 */
import { collect, HOME, shellEnv, StopError } from './environment.mjs';

export const POSTGRES = 're0-dev-pg';
export const CONTAINERS = Object.freeze([
  { name: POSTGRES, port: 5432, what: 'Postgres' },
  { name: 're0-dev-storage', port: 9000, what: 'the file store' },
]);

/** The database's oid and the server's start time: as database.mts reads them. */
const IDENTITY = "select oid::text || ' ' || extract(epoch from pg_postmaster_start_time())::text from pg_database where datname = current_database()";

/** Docker on this computer, whatever DOCKER_HOST, DOCKER_CONTEXT, DOCKER_CONFIG or HOME say in the shell. */
export async function connectDocker(target, tools, stopped) {
  const env = { ...shellEnv(), HOME, PATH: tools.dockerPath ?? process.env.PATH ?? '' };
  const run = tools.runDocker ?? ((args, options) => collect(tools.docker, args, options));
  const context = await run(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { env });
  if (context.code !== 0) throw new StopError(`${stopped}: Docker did not answer. Open Docker and try again.`);
  const host = context.stdout.trim();
  if (!/^unix:\/\/\/[^\s]+$/.test(host)) throw new StopError(`${stopped}: the current Docker context is not on this computer.`);
  const command = (args) => ['--host', host, ...args];
  const exec = (args, options = {}) => run(command(['exec', ...(options.input !== undefined ? ['-i'] : []), POSTGRES, ...args]), { env, ...options });
  return {
    env,
    command,
    exec,
    inspect: (name, format) => run(command(['inspect', '--type', 'container', '--format', format, name]), { env }),
    psql: (query, options) => exec(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-U', target.user, '-d', target.database, '-c', query], options),
  };
}

/** Each container runs, and publishes exactly its own port, on this computer only. */
async function checkPorts(docker, stopped) {
  for (const { name, port, what } of CONTAINERS) {
    const { code, stdout } = await docker.inspect(name, '{"running":{{json .State.Running}},"ports":{{json .NetworkSettings.Ports}}}');
    let found = null;
    try {
      found = code === 0 ? JSON.parse(stdout) : null;
    } catch {
      /* Anything but an answer stops below. */
    }
    if (found?.running !== true) throw new StopError(`${stopped}: the ${name} container is not running. Start it with:\n\n  npm run db:up`);
    /* A port that is not published is null. */
    const published = Object.entries(found.ports ?? {}).flatMap(([inside, bindings]) => (bindings ?? []).map((one) => `${one.HostIp}:${one.HostPort} ${inside}`));
    if (published.length !== 1 || published[0] !== `127.0.0.1:${port} ${port}/tcp`) {
      throw new StopError(`${stopped}: the ${name} container (${what}) must publish only 127.0.0.1:${port}. Check it against docker-compose.yml.`);
    }
  }
}

/** `answered`: what the database on 127.0.0.1:5432 said about itself. */
export async function checkServer(target, answered, tools, stopped) {
  const docker = await connectDocker(target, tools, stopped);
  await checkPorts(docker, stopped);
  const { code, stdout } = await docker.psql(IDENTITY);
  if (code !== 0 || stdout.trim() === '') throw new StopError(`${stopped}: the ${POSTGRES} container did not answer.`);
  if (stdout.trim() !== answered.identity) {
    throw new StopError(`${stopped}: the database on 127.0.0.1:5432 is not the one in the ${POSTGRES} container. Check what uses port 5432.`);
  }
  return docker;
}
