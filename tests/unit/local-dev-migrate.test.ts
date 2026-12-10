import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { planMigrations, type AppliedRow } from '../../scripts/dev/database.mjs';
import { applyMigrations, CutoverRefused } from '../../scripts/database-cutover.mjs';
import { localMigrations } from '../../scripts/migration-journal.mjs';
import { fakes, PORTS, writeFakes, type FakeConfig } from '../fixtures/dev-fakes.mjs';

/* `npm run db:migrate` with stand-ins for docker, db:deploy, the database and the lock (tests/fixtures/dev-fakes.mts). */

const m = (n: number, when = n * 10) => ({ tag: `000${n}`, hash: `h${n}`, when });
const row = (n: number, createdAt: number | null = n * 10): AppliedRow => ({ hash: `h${n}`, createdAt });

let dir = '';
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 're0 migrate ')));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const READY: FakeConfig = { local: [m(1), m(2), m(3)], applied: [row(1)] };
const calls = () => (existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n') : []);
const kitRan = () => calls().some((call) => call.startsWith('kit '));
const dumped = () => calls().some((call) => call.includes('"pg_dump"'));
const backups = (end: string) => (existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')).filter((file) => file.endsWith(end)) : []);
const printed = (method: 'log' | 'warn' | 'error') => vi.mocked(console[method]).mock.calls.flat().join('\n');

async function run(config: FakeConfig, argv: string[] = []): Promise<{ code: number; message: string }> {
  writeFakes(dir, config);
  const { migrate } = await import(/* @vite-ignore */ pathToFileURL(resolve('scripts/dev/migrate.mjs')).href);
  const { target, tools } = fakes(dir);
  try {
    return { code: await migrate(target, argv, tools), message: '' };
  } catch (error) {
    const { message, exitCode } = error as { message: string; exitCode?: number };
    if (exitCode === undefined) throw error;
    return { code: exitCode, message };
  }
}

describe('what db:deploy would run', () => {
  const local = [m(1), m(2), m(3)];
  const cases: [string, AppliedRow[], ReturnType<typeof m>[]][] = [
    ['nothing applied', [], local],
    ['some applied', [row(1)], local],
    ['all applied', [row(1), row(2), row(3)], local],
    ['applied in another order', [row(3), row(1), row(2)], local],
    ['files in another order', [row(1)], [m(3), m(1), m(2)]],
    ['an applied one with a later time, and a new one', [row(2)], [m(2, 50), m(3, 60)]],
    ['one that would be skipped', [row(1), row(3)], local],
    ['an edited one', [row(1), { hash: 'old', createdAt: 20 }], local],
    ['a repeated row', [row(1), row(1)], local],
    ['a repeated time', [row(1), { hash: 'x', createdAt: 10 }], local],
    ['an older checkout', [row(1), row(2), row(3)], [m(1)]],
    ['a row without a time', [row(1), row(2, null)], local],
    ['only a row without a time', [row(1, null)], [m(1), m(2)]],
    ['two files with the same time', [row(1)], [m(1), m(2, 20), m(3, 20)]],
  ];

  /** A migrations folder whose files hash to `h<n>`'s own text, and what they really hash to. */
  function folderFor(files: ReturnType<typeof m>[]) {
    const folder = join(dir, `migrations-${Math.random().toString(16).slice(2)}`);
    mkdirSync(join(folder, 'meta'), { recursive: true });
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ entries: files.map((file) => ({ tag: file.tag, when: file.when })) }));
    for (const file of files) writeFileSync(join(folder, `${file.tag}.sql`), `select '${file.hash}';`);
    const real = new Map(localMigrations(folder).map((one) => [one.tag, one.hash]));
    return { folder, real };
  }

  it.each(cases)('is what its own code runs, or refuses: %s', async (_name, applied, files) => {
    const { folder, real } = folderFor(files);
    const hash = (name: string) => files.find((file) => file.hash === name)?.tag;
    /* The applied rows, with the hashes the files really have. */
    const rows = applied.map((one) => ({ hash: hash(one.hash) ? real.get(hash(one.hash)!)! : one.hash, createdAt: one.createdAt }));
    const ran: string[] = [];
    const db = {
      query: async (text: string, params: unknown[] = []) => {
        if (text.includes('select created_at::text')) return { rows: rows.map((one) => ({ created_at: one.createdAt === null ? null : String(one.createdAt) })) };
        if (text.startsWith('insert into drizzle.__drizzle_migrations')) ran.push(`${params[0]} ${params[1]}`);
        return { rows: [] };
      },
    };
    const plan = planMigrations(rows, localMigrations(folder));
    const outcome = await applyMigrations(db, folder).then(() => 'applied', (error: unknown) => (error instanceof CutoverRefused ? 'refused' : String(error)));
    expect(outcome).toBe(plan.skipped.length > 0 ? 'refused' : 'applied');
    if (outcome === 'applied') expect(plan.run.map((file) => `${file.hash} ${file.when}`)).toEqual(ran);
    expect(createHash('sha256').update(`select '${files[0]!.hash}';`).digest('hex')).toBe(real.get(files[0]!.tag));
  });

  it('is compared with every applied row, each used once', () => {
    const plan = (applied: AppliedRow[], files = local) => {
      const { run: running, ...rest } = planMigrations(applied, files);
      return { run: running.map((file) => file.tag), ...rest };
    };
    const none = { run: [], again: [], missing: [], skipped: [], edited: [], moved: [], repeated: [], unknown: 0 };
    expect(plan([row(1), row(2), row(3)])).toEqual(none);
    expect(plan([row(3), row(1), row(2)])).toEqual(none);
    expect(plan([])).toEqual({ ...none, run: ['0001', '0002', '0003'], missing: ['0001', '0002', '0003'] });
    expect(plan([row(2)], [m(2, 50), m(3, 60)])).toEqual({ ...none, run: ['0002', '0003'], again: ['0002'], missing: ['0003'], moved: ['0002'] });
    expect(plan([row(1), row(3)])).toEqual({ ...none, missing: ['0002'], skipped: ['0002'] });
    expect(plan([row(1), { hash: 'old', createdAt: 20 }])).toEqual({ ...none, run: ['0003'], missing: ['0003'], edited: ['0002'] });
    expect(plan([row(1), row(1), row(2), row(3)])).toEqual({ ...none, unknown: 1 });
    expect(plan([row(1), { hash: 'x', createdAt: 10 }, row(2), row(3)])).toEqual({ ...none, unknown: 1 });
    expect(plan([row(1), row(2), row(3)], [m(1)])).toEqual({ ...none, unknown: 2 });
    expect(plan([row(1)], [m(1), m(2, 20), m(3, 20)])).toMatchObject({ repeated: ['0002', '0003'] });
    expect(plan([row(1)], [m(1), m(2), { ...m(3), hash: 'h2' }])).toMatchObject({ repeated: ['0002', '0003'] });
  });
});

describe('a migration', () => {
  it('is backed up, checked, applied and checked again, all under one lock', async () => {
    expect(await run(READY)).toEqual({ code: 0, message: '' });
    expect(backups('.dump')).toEqual(['made_up-20260102T030405Z.dump']);
    expect(readFileSync(join(dir, 'backups', backups('.dump')[0]!), 'utf8')).toBe('made-up dump');
    expect([statSync(join(dir, 'backups')).mode & 0o777, statSync(join(dir, 'backups', backups('.dump')[0]!)).mode & 0o777]).toEqual([0o700, 0o600]);
    expect(backups('.part')).toEqual([]);
    expect(readFileSync(join(dir, 'backups', '.gitignore'), 'utf8')).toBe('*\n');
    expect(printed('log')).toContain('read in full, but it was not restored');

    const steps = calls().map((call) => {
      if (!call.startsWith('docker ')) return call.startsWith('kit ') ? 'kit' : call;
      const args = JSON.parse(call.slice(7)) as string[];
      return args.includes('pg_dump') ? 'dump' : args.includes('pg_restore') ? 'read back' : args.at(-1)!.includes('pg_postmaster_start_time') ? 'identity' : null;
    }).filter((step) => step !== null);
    expect(steps).toEqual([
      'lock', 'query state', 'identity', 'port', 'port', 'dump', 'read back', 'read back',
      'port', 'port', 'query state', 'identity', 'check lock', 'kit', 'query state', 'identity', 'check lock', 'release',
    ]);
  });

  it('uses only the docker it was given, and gives it and db:deploy nothing from the shell', async () => {
    for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'MADE_UP_SECRET', 'PGHOST']) vi.stubEnv(name, 'FAKE_7d1c');
    vi.stubEnv('HOME', join(dir, 'another home'));
    vi.stubEnv('DATABASE_URL', 'postgres://FAKE_7d1c@db.invalid/live');
    try {
      expect((await run(READY)).code).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
    const docker = JSON.parse(readFileSync(join(dir, 'docker-env.json'), 'utf8')) as Record<string, string>;
    const kit = JSON.parse(readFileSync(join(dir, 'kit-env.json'), 'utf8')) as Record<string, string>;
    expect(docker.PATH).toBe(join(dir, 'bin'));
    expect(docker.HOME).not.toBe(join(dir, 'another home'));
    expect(JSON.stringify([docker, kit])).not.toContain('FAKE_7d1c');
    expect(kit).toMatchObject({ DB_DRIVER: 'pg', DATABASE_URL: 'postgres://made-up:made-up@127.0.0.1:1/made_up', DATABASE_URL_UNPOOLED: 'postgres://made-up:made-up@127.0.0.1:1/made_up' });
    expect(Object.keys(kit).filter((name) => /^(DATABASE_WS_PROXY|PG|S3_|STORAGE_|VERCEL|AWS_)/.test(name))).toEqual([]);
    expect(calls().find((call) => call.startsWith('kit '))).toBe('kit ["deploy"]');
    expect(kit.NODE_OPTIONS).toContain('guard.cjs');
    expect(calls().filter((call) => call.startsWith('docker ')).every((call) => /^docker \["(context|--host","unix:\/\/\/made\/up\.sock)"/.test(call))).toBe(true);
  });

  it('does nothing, and makes no backup, when there is nothing to apply', async () => {
    for (const applied of [[row(1), row(2), row(3)], [row(1), row(2), row(3), row(4)]]) {
      expect(await run({ ...READY, applied })).toEqual({ code: 0, message: '' });
      expect([dumped(), kitRan()]).toEqual([false, false]);
    }
  });

  it('takes no options', async () => {
    expect(await run(READY, ['--force'])).toMatchObject({ code: 2, message: expect.stringContaining('takes no options') });
    expect(calls()).toEqual([]);
  });
});

describe('it stops before the backup', () => {
  const cases: [string, Partial<FakeConfig>, string][] = [
    ['an applied migration would run again', { local: [m(2, 50), m(3, 60)], applied: [row(2)] }, '0002: already applied, but `db:deploy` would run it again'],
    ['only an applied migration would run', { local: [m(2, 50)], applied: [row(2)] }, '0002: already applied'],
    ['the database has an unknown migration', { applied: [row(1), { hash: 'x', createdAt: 5 }] }, '1 applied migration(s) are not in this checkout'],
    ['a row is there twice', { applied: [row(1), row(1)] }, 'listed more than once'],
    ['a time is there twice', { applied: [row(1), { hash: 'x', createdAt: 10 }] }, '1 applied migration(s)'],
    ['one was edited', { applied: [row(1), { hash: 'old', createdAt: 20 }] }, '0002: applied with another text'],
    ['one would be skipped', { applied: [row(1), row(3)] }, 'Only a migration that has never run on any database'],
    ['two files have the same time', { local: [m(1), m(2, 20), m(3, 20)] }, '0002, 0003: the same text or `when`'],
    ['a row has no time', { applied: [row(1), row(2, null)] }, 'has no time'],
    ['db:deploy would move the old app out of public', { deploy: { archive: true, reason: 'public holds the old app' } }, 'production switch-over'],
    ['db:deploy refuses the schema', { deploy: { refuse: 'public holds tables of neither' } }, 'refuses this database: public holds tables of neither'],
    ['the lock is taken', { lock: 'taken' }, 'another `npm run db:migrate` is running'],
    ['the lock cannot be taken', { lock: 'fails' }, '127.0.0.1:5432'],
    ['the site is running', { busyAt: 1 }, 'port 1 is in use'],
    ['the sign-in page is running', { busyAt: 2 }, 'port 2 is in use'],
    ['Docker is not on this computer', { dockerHost: 'tcp://docker.invalid:2376' }, 'not on this computer'],
    ['Docker is reached over ssh', { dockerHost: 'ssh://docker.invalid' }, 'not on this computer'],
    ['the Postgres container is missing', { containers: { ...PORTS, 're0-dev-pg': null } }, 're0-dev-pg container is not running'],
    ['the file store container is not running', { containers: { ...PORTS, 're0-dev-storage': { ...PORTS['re0-dev-storage'], running: false } } }, 're0-dev-storage container is not running'],
    ['Postgres is open to the network', { containers: { ...PORTS, 're0-dev-pg': { running: true, ports: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] } } } }, 'must publish only 127.0.0.1:5432'],
    ['the file store has another port', { containers: { ...PORTS, 're0-dev-storage': { running: true, ports: { '9000/tcp': [{ HostIp: '127.0.0.1', HostPort: '9001' }] } } } }, 'must publish only 127.0.0.1:9000'],
    ['the file store is open to the network', { containers: { ...PORTS, 're0-dev-storage': { running: true, ports: { '9000/tcp': [{ HostIp: '0.0.0.0', HostPort: '9000' }] } } } }, 'must publish only 127.0.0.1:9000'],
    ['a container has one more port', { containers: { ...PORTS, 're0-dev-pg': { running: true, ports: { ...PORTS['re0-dev-pg'].ports, '8080/tcp': [{ HostIp: '127.0.0.1', HostPort: '8080' }] } } } }, 'must publish only 127.0.0.1:5432'],
    ['127.0.0.1:5432 is another database', { containerIdentity: { 1: '16384 1600000000.5' } }, 'the database on 127.0.0.1:5432 is not the one in the re0-dev-pg container'],
    ['the container does not answer', { containerIdentity: { 1: '' } }, 'the re0-dev-pg container did not answer'],
  ];

  it.each(cases)('when %s', async (_name, config, message) => {
    const result = await run({ ...READY, ...config });
    expect(result).toMatchObject({ code: 1, message: expect.stringContaining(message) });
    expect(result.message).toMatch(/^Nothing was migrated/);
    expect([dumped(), kitRan(), existsSync(join(dir, 'backups'))]).toEqual([false, false, false]);
    if (!config.lock) expect(calls().at(-1)).toBe('release');
  });

  it('accepts a port that the image offers but nothing publishes', async () => {
    expect((await run({ ...READY, containers: { ...PORTS, 're0-dev-pg': { running: true, ports: { ...PORTS['re0-dev-pg'].ports, '8080/tcp': null } } } })).code).toBe(0);
  });
});

describe('without a good backup', () => {
  const cases: [string, Partial<FakeConfig>, string][] = [
    ['the size cannot be read', { size: 'nothing' }, 'size of the database'],
    ['there is too little space', { freeBytes: 1000 }, 'enough free disk space'],
    ['pg_dump fails', { dump: 'fails' }, 'pg_dump did not finish'],
    ['the disk is full while it is written', { dump: 'disk-full' }, 'The disk may be full'],
    ['the disk is full at the end', { flush: 'disk-full' }, 'The disk is full'],
    ['its contents cannot be listed', { list: 'fails' }, 'list of contents could not be read'],
    ['a table is not in it', { list: 'without-a-table' }, '1 table(s) are not in it'],
    ['it cannot be read back', { restore: 'fails' }, 'could not be read back in full'],
  ];

  it.each(cases)('nothing is migrated: %s', async (_name, config, message) => {
    const result = await run({ ...READY, ...config });
    expect(result).toMatchObject({ code: 1, message: expect.stringContaining(message) });
    expect(result.message).toMatch(/^Nothing was migrated/);
    expect(kitRan()).toBe(false);
    expect([backups('.dump'), backups('.part')]).toEqual([[], []]);
    expect(calls().at(-1)).toBe('release');
  });

  it('never replaces another backup, and reports but keeps unfinished ones', async () => {
    mkdirSync(join(dir, 'backups'));
    const kept = { 'made_up-20260102T030405Z.dump': 'first', 'made_up-20260102T030405Z-2.dump': 'second', 'made_up-old.part': 'earlier' };
    for (const [file, text] of Object.entries(kept)) writeFileSync(join(dir, 'backups', file), text);
    expect((await run(READY)).code).toBe(0);
    for (const [file, text] of Object.entries(kept)) expect(readFileSync(join(dir, 'backups', file), 'utf8')).toBe(text);
    expect(readFileSync(join(dir, 'backups', 'made_up-20260102T030405Z-3.dump'), 'utf8')).toBe('made-up dump');
    expect(printed('warn')).toContain('made_up-old.part');
    expect(backups('.part')).toEqual(['made_up-old.part']);
  });
});

describe('it stops after the backup, before db:deploy', () => {
  const cases: [string, Partial<FakeConfig>, string][] = [
    ['the site was started', { busyAt: 3 }, 'port 1 is in use'],
    ['the sign-in page was started', { busyAt: 4 }, 'port 2 is in use'],
    ['a migration was applied meanwhile', { reads: { 2: { applied: [row(1), row(2)] } } }, 'changed during the backup'],
    ['a row changed that db:deploy does not look at', { reads: { 2: { applied: [{ hash: 'other', createdAt: 10 }] } } }, 'changed during the backup'],
    ['the files changed', { reads: { 2: { local: [m(1), m(2)] } } }, 'changed during the backup'],
    ['another server answers', { reads: { 2: { identity: 'another' } } }, 'changed during the backup'],
    ['the container is another one', { containerIdentity: { 2: 'another' } }, 'is not the one in the re0-dev-pg container'],
    ['the database does not answer', { reads: { 2: { fail: true } } }, 'made-up failure'],
    ['the lock is gone', { lockChecks: { 1: false } }, 'its lock was lost'],
  ];

  it.each(cases)('when %s', async (_name, config, message) => {
    const result = await run({ ...READY, ...config }).catch((error: Error) => ({ code: 1, message: error.message }));
    expect(result).toMatchObject({ code: 1, message: expect.stringContaining(message) });
    expect(result.message).not.toContain('All migrations');
    expect(kitRan()).toBe(false);
    expect(backups('.dump')).toHaveLength(1);
    expect(calls().at(-1)).toBe('release');
  });
});

describe('after db:deploy, the result is unknown and the backup is named', () => {
  const cases: [string, Partial<FakeConfig>, string][] = [
    ['it fails', { kit: 'fails' }, '`db:deploy` did not finish'],
    ['it applies nothing', { kit: 'nothing' }, 'not exactly what it should be'],
    ['it applies only some', { kit: 'partly' }, 'not exactly what it should be'],
    ['it applies one twice', { kit: 'twice' }, 'not exactly what it should be'],
    ['an earlier row is gone', { reads: { 3: { applied: [row(2), row(3)] } } }, 'not exactly what it should be'],
    ['the database does not answer', { reads: { 3: { fail: true } } }, 'could not be checked afterwards'],
    ['another server answers', { reads: { 3: { identity: 'another' } }, containerIdentity: { 3: 'another' } }, 'another database answered afterwards'],
    ['the container is another one', { containerIdentity: { 3: 'another' } }, 'could not be checked afterwards'],
    ['the lock is gone', { lockChecks: { 2: false } }, 'its lock was lost while the result was being checked'],
  ];

  it.each(cases)('when %s', async (_name, config, message) => {
    const result = await run({ ...READY, ...config });
    expect(result).toMatchObject({ code: 1, message: expect.stringContaining(message) });
    expect(result.message).toMatch(/^The result is unknown/);
    expect(result.message).not.toMatch(/Not started|Nothing was migrated/);
    expect(result.message).toContain(backups('.dump')[0]);
    expect([kitRan(), printed('log').includes('All migrations are applied')]).toEqual([true, false]);
    expect(calls().at(-1)).toBe('release');
  });
});

describe('when it is interrupted', () => {
  const until = async (file: string) => {
    for (let i = 0; i < 400 && !existsSync(join(dir, file)); i += 1) await new Promise((next) => setTimeout(next, 25));
    expect(existsSync(join(dir, file))).toBe(true);
  };
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  /**
   * Runs it as a process of its own, and sends it `signal` twice when
   * `started` exists. It cannot end before both have arrived: releasing its
   * lock, the last thing it does, waits for the file `go`, made only then.
   */
  async function interrupt(config: FakeConfig, started: string, signal: NodeJS.Signals | null) {
    writeFakes(dir, { ...config, holdRelease: true });
    const child = spawn(process.execPath, ['--import', 'tsx', resolve('tests/fixtures/dev-fakes.mts'), dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (data) => (text += data));
    child.stderr.on('data', (data) => (text += data));
    const ended = new Promise<number | null>((done) => child.on('close', done));
    await until(started);
    if (signal) {
      child.kill(signal);
      child.kill(signal);
    }
    /* No limit of its own: when pg_dump cannot be ended, the command tries for 10 s first. The test's timeout still holds. */
    let over = false;
    void ended.then(() => (over = true));
    while (!over && !existsSync(join(dir, 'releasing'))) await new Promise((next) => setTimeout(next, 25));
    writeFileSync(join(dir, 'go'), '');
    return { code: await ended, text };
  }

  it.each([['SIGINT', 130], ['SIGQUIT', 131], ['SIGTERM', 143], ['SIGHUP', 129]] as const)('%s during the backup ends its own pg_dump and removes only its own file', async (signal, code) => {
    mkdirSync(join(dir, 'backups'));
    writeFileSync(join(dir, 'backups', 'made_up-old.part'), 'earlier');
    const result = await interrupt({ ...READY, dump: 'hangs' }, 'dump-started', signal);
    expect(result.code).toBe(code);
    expect(result.text).toContain('Nothing was migrated: it was stopped.');
    expect(result.text).toContain('The unfinished backup was removed.');
    expect([backups('.part'), backups('.dump'), kitRan()]).toEqual([['made_up-old.part'], [], false]);
    const label = readFileSync(join(dir, 'dump-label'), 'utf8').replace('PGAPPNAME=', '');
    expect(label).toMatch(/^re0-backup-[0-9a-f]{16}$/);
    expect(readFileSync(join(dir, 'ended'), 'utf8')).toContain(`application_name = '${label}'`);
    expect(alive(Number(readFileSync(join(dir, 'dump-started'), 'utf8')))).toBe(false);
    expect(calls().at(-1)).toBe('release');
  }, 30_000);

  it('keeps the file and names it when pg_dump cannot be ended', async () => {
    const result = await interrupt({ ...READY, dump: 'ignores-end' }, 'dump-started', 'SIGINT');
    expect(result.code).toBe(130);
    expect(backups('.part')).toHaveLength(1);
    expect(result.text).toContain('was NOT removed');
    expect(result.text).toContain(backups('.part')[0]);
    expect(kitRan()).toBe(false);
  }, 30_000);

  it('stops while the backup is read back', async () => {
    const result = await interrupt({ ...READY, restore: 'hangs' }, 'restore-started', 'SIGINT');
    expect(result.code).toBe(130);
    expect(result.text).toContain('Nothing was migrated: it was stopped.');
    expect([backups('.part'), backups('.dump'), kitRan()]).toEqual([[], [], false]);
  }, 30_000);

  it.each([['a signal', 'SIGINT', undefined, 130, 'it was stopped while'], ['a lost lock', null, 'kit-started', 1, 'its lock was lost while']] as const)(
    '%s stops db:deploy, and the result must be checked', async (_name, signal, loseLockAt, code, message) => {
      const result = await interrupt({ ...READY, kit: 'hangs', ...(loseLockAt ? { loseLockAt } : {}) }, 'kit-started', signal);
      expect(result.code).toBe(code);
      expect(result.text).toContain(`The result is unknown: ${message}`);
      expect(result.text).toContain(backups('.dump')[0]);
      expect(alive(Number(readFileSync(join(dir, 'kit-started'), 'utf8')))).toBe(false);
      expect(calls().at(-1)).toBe('release');
    }, 30_000);

  it('a lock lost during the backup stops it before db:deploy', async () => {
    const result = await interrupt({ ...READY, dump: 'hangs', loseLockAt: 'dump-started' }, 'dump-started', null);
    expect(result.code).toBe(1);
    expect(result.text).toContain('Nothing was migrated: its lock was lost.');
    expect([backups('.part'), kitRan()]).toEqual([[], false]);
  }, 30_000);
});
