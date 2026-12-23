import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mergeCompose, parseComposeYaml, type Yaml, type YamlMap } from '../fixtures/compose-yaml';

/*
 * What the files say, read as Compose and Docker read them as far as that is
 * possible without either. None of this shows that a container works.
 */
const read = (path: string) => readFileSync(path, 'utf8');
/** A file without its comments. */
const code = (path: string) => read(path).replace(/^\s*#.*$/gm, '');
const parse = (name: string) => parseComposeYaml(read(join('deploy', name)));
const WHICH = ['test', 'production'] as const;
/** Compose with the storage setup's files too: test only, production has no store of its own. */
const withSetup = (which: string) => (which === 'test' ? merged(which, 'compose.storage.yaml', 'compose.storage.test.yaml') : merged(which));
const merged = (which: string, ...more: string[]) => [`compose.${which}.yaml`, ...more].reduce((all, name) => mergeCompose(all, parse(name)), parse('compose.yaml'));
const services = (file: YamlMap) => file.services as Record<string, YamlMap>;
const DIGEST = /@sha256:[0-9a-f]{64}$/;
/**
 * A folder with one stand-in program, made once for a whole describe: the
 * first run of a newly written program can take most of a second on macOS,
 * which made a test that wrote its own every time slow under load.
 */
function stubFolder(prefix: string, name: string, script: string) {
  const bin = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(bin, name), script);
  chmodSync(join(bin, name), 0o755);
  return bin;
}

describe('the YAML reader these tests use', () => {
  it('reads what the files use', () => {
    const file = parseComposeYaml(["x-a: &a", '  one: 1', '  list:', '    - x', "b:", '  <<: *a', "  one: 'it''s'", "  test: ['A', \"b c\"]", '  empty:', '  none: {}', '  volumes:', '    - v:/data', '    - type: bind', '      source: ${X:?set it}/y', '      bind:', '        create_host_path: false', '  after: last'].join('\n'));
    expect(file).toEqual({
      'x-a': { one: '1', list: ['x'] },
      b: { one: "it's", list: ['x'], test: ['A', 'b c'], empty: null, none: {}, volumes: ['v:/data', { type: 'bind', source: '${X:?set it}/y', bind: { create_host_path: 'false' } }], after: 'last' },
    });
  });

  it.each([
    ['a second key in plain text', 'a: ${X:?set it: now}'],
    ['a repeated key', 'a: 1\na: 2'],
    ['a tab', 'a:\n\tb: 1'],
    ['odd indentation', 'a: 1\n  b: 2'],
    ['a block of text', 'a: |\n  b'],
    ['an unknown alias', 'a: *b'],
    ['a comment after a value', 'a: 1 # b'],
    ['a list without quotes', 'a: [b, c]'],
  ])('refuses %s rather than guess', (_, text) => {
    expect(() => parseComposeYaml(text)).toThrow(/line \d+/);
  });
});

describe('Compose files', () => {
  it('can all be read', () => {
    const names = readdirSync('deploy').filter((name) => name.endsWith('.yaml'));
    expect(names.sort()).toEqual(['compose.production.yaml', 'compose.storage.test.yaml', 'compose.storage.yaml', 'compose.test.yaml', 'compose.yaml']);
    for (const name of names) expect(Object.keys(services(parse(name))).length).toBeGreaterThan(0);
  });

  it.each(WHICH)('%s: each service is hardened, on the right networks, with the right user, limits and stop time', (which) => {
    const all = services(merged(which));
    expect(Object.keys(all).sort()).toEqual(which === 'test' ? ['app', 'caddy', 'cron', 'migrate', 'postgres', 'storage'] : ['app', 'caddy', 'cron', 'migrate']);
    for (const [name, service] of Object.entries(all)) {
      expect([name, service.platform, service.cap_drop, service.security_opt]).toEqual([name, 'linux/amd64', ['ALL'], ['no-new-privileges:true']]);
      expect([name, service.privileged, service.network_mode, service.pid, service.devices]).toEqual([name, undefined, undefined, undefined, undefined]);
      expect((service.logging as YamlMap).options).toEqual({ 'max-size': '10m', 'max-file': '5' });
      for (const limit of ['mem_limit', 'cpus', 'pids_limit']) expect([name, limit, service[limit]]).toEqual([name, limit, expect.stringMatching(/^\d+[mg]?$/)]);
      expect(JSON.stringify(service)).not.toContain('docker.sock');
    }
    const table = Object.fromEntries(Object.entries(all).map(([name, { networks, user, read_only, cap_add, restart, stop_grace_period, profiles }]) => [name, { networks, user, read_only, cap_add, restart, stop_grace_period, profiles }]));
    const none = { user: undefined, cap_add: undefined, profiles: undefined, read_only: 'true', restart: 'unless-stopped' };
    expect(table).toEqual({
      caddy: { ...none, networks: ['edge'], cap_add: ['NET_BIND_SERVICE'], stop_grace_period: '17m' },
      app: { ...none, networks: ['edge', 'data', 'storage'], stop_grace_period: '17m' },
      cron: { ...none, networks: ['edge'], stop_grace_period: '10s' },
      ...(which === 'test'
        ? {
            postgres: { ...none, networks: ['data'], read_only: undefined, cap_add: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID'], stop_grace_period: '5m' },
            storage: { ...none, networks: ['storage'], user: '10001:10001', stop_grace_period: '2m' },
          }
        : {}),
      migrate: { ...none, networks: ['data'], restart: 'no', stop_grace_period: '30m', profiles: ['migrate'] },
    });
    /* Production joins the existing database's and store's networks, and makes neither. */
    expect(merged(which).networks).toEqual(
      which === 'test'
        ? { edge: {}, data: { internal: 'true' }, storage: { internal: 'true' } }
        : {
            edge: {},
            data: { name: expect.stringMatching(/^\$\{RE0_PRODUCTION_DB_NETWORK:\?/), external: 'true' },
            storage: { name: expect.stringMatching(/^\$\{RE0_PRODUCTION_STORAGE_NETWORK:\?/), external: 'true' },
          },
    );
  });

  it.each(WHICH)('%s: only Caddy publishes ports', (which) => {
    const published = Object.entries(services(merged(which))).filter(([, service]) => service.ports !== undefined);
    expect(published.map(([name]) => name)).toEqual(['caddy']);
    expect(published[0]![1].ports).toEqual(
      which === 'test'
        ? ['127.0.0.1:${RE0_TEST_PORT:-8443}:${RE0_TEST_PORT:-8443}/tcp']
        : ['0.0.0.0:80:80/tcp', '0.0.0.0:443:443/tcp', '0.0.0.0:443:443/udp'],
    );
  });

  it.each(WHICH)('%s: each service mounts only what is its own', (which) => {
    const file = merged(which);
    const upper = which.toUpperCase();
    const mounts = Object.fromEntries(
      Object.entries(services(file)).map(([name, service]) => [
        name,
        ((service.volumes ?? []) as Yaml[]).map((volume) => {
          if (typeof volume === 'string') return volume;
          const { source, target, type, read_only, bind } = volume as Record<string, Yaml>;
          expect([name, type, read_only, bind]).toEqual([name, 'bind', 'true', { create_host_path: 'false' }]);
          return `${String(source).replace(/:\?[^}]*\}/, '}')}:${String(target)}`;
        }),
      ]),
    );
    const secrets = (name: string) => `\${RE0_${upper}_SECRETS_DIR}/${name}:/run/secrets/re0`;
    expect(mounts).toEqual({
      caddy: ['caddy-data:/data', 'caddy-config:/config', './caddy:/etc/caddy', ...(which === 'test' ? [secrets('caddy')] : [])],
      app: [secrets('app'), `\${RE0_${upper}_ENCRYPTION_KEY_FILE}:/run/secrets/re0-encryption/CREDENTIAL_ENCRYPTION_KEY`],
      cron: [secrets('cron')],
      ...(which === 'test'
        ? {
            postgres: ['postgres-data:/var/lib/postgresql', './postgres:/docker-entrypoint-initdb.d', secrets('postgres')],
            storage: ['storage-data:/data', './storage:/storage', secrets('storage')],
          }
        : {}),
      migrate: [secrets('migrate')],
    });
    const volume = (name: string, external: boolean) => [name, { name: `re0-${which}-${name}`, ...(external ? { external: 'true' } : {}) }];
    /* Production has no volume of data: the database and store are not its own. */
    expect(file.volumes).toEqual(
      Object.fromEntries(which === 'test' ? [volume('caddy-data', false), volume('caddy-config', false), volume('postgres-data', false), volume('storage-data', false)] : [volume('caddy-data', true), volume('caddy-config', false)]),
    );
  });

  it('require every setting that names a file, a host or an image, and give secrets no other way in', () => {
    for (const which of WHICH) {
      const text = JSON.stringify(withSetup(which));
      for (const [, name] of text.matchAll(/\$\{(RE0_[A-Z_]*(?:DIR|FILE|IMAGE|NETWORK))(?![A-Z0-9_])[^}]*\}/g)) expect(text).not.toMatch(new RegExp(`\\$\\{${name}(?!:\\?)`));
      for (const [service, { environment }] of Object.entries(services(merged(which)))) {
        /* The browser gets PADDLE_CLIENT_TOKEN anyway, and INDEXNOW_KEY is public by the protocol: the site serves it at /<key>.txt (lib/http/indexnow-key.ts). */
        const names = Object.keys((environment ?? {}) as YamlMap).filter((name) => name !== 'PADDLE_CLIENT_TOKEN' && name !== 'INDEXNOW_KEY');
        expect([service, names.filter((name) => /(_KEY|_SECRET|_TOKEN|PASSWORD)$|^DATABASE_URL|^VERCEL/.test(name))]).toEqual([service, []]);
      }
    }
    const { environment } = services(merged('test')).app as { environment: YamlMap };
    expect(environment).toMatchObject({ DB_DRIVER: 'pg', STORAGE_DRIVER: 's3', RE0_ENV: 'test', PADDLE_ENVIRONMENT: 'sandbox' });
    expect((services(merged('production')).app as { environment: YamlMap }).environment).toMatchObject({ DB_DRIVER: 'pg', RE0_ENV: 'production', PADDLE_ENVIRONMENT: expect.stringMatching(/^\$\{PADDLE_ENVIRONMENT:\?/) });
    /* Off unless production's settings turn it on; the test site is always noindex. */
    for (const service of ['app', 'caddy']) {
      expect((services(merged('production'))[service] as { environment: YamlMap }).environment.RE0_NOINDEX).toBe('${RE0_NOINDEX:-0}');
      expect((services(merged('test'))[service] as { environment?: YamlMap }).environment?.RE0_NOINDEX).toBeUndefined();
    }
    expect(code('deploy/production.env.example')).toMatch(/^RE0_NOINDEX=0$/m);
    /* The www redirect is Caddy's alone, off unless production's settings turn it on. */
    expect((services(merged('production')).caddy as { environment: YamlMap }).environment.RE0_WWW_REDIRECT).toBe('${RE0_WWW_REDIRECT:-0}');
    expect((services(merged('production')).app as { environment: YamlMap }).environment.RE0_WWW_REDIRECT).toBeUndefined();
    expect((services(merged('test')).caddy as { environment?: YamlMap }).environment?.RE0_WWW_REDIRECT).toBeUndefined();
    expect(code('deploy/production.env.example')).toMatch(/^RE0_WWW_REDIRECT=0$/m);
  });

  it('pin every image by digest, or take it from a setting with no default', () => {
    for (const which of WHICH) {
      for (const [name, { image }] of Object.entries(services(withSetup(which)))) {
        if (name === 'cron') expect(image).toBe(services(merged(which)).app!.image);
        else if (name === 'app' || name === 'migrate') expect(image).toMatch(new RegExp(`^\\$\\{RE0_${name.toUpperCase()}_IMAGE:\\?[^}]+\\}$`));
        else expect([name, image]).toEqual([name, expect.stringMatching(DIGEST)]);
      }
    }
    const all = services(merged('test', 'compose.storage.yaml', 'compose.storage.test.yaml'));
    expect(all['storage-setup']!.image).toBe(all.storage!.image);
  });

  it('run no migration at start-up, and start no storage or migration unless asked', () => {
    for (const which of WHICH) {
      const all = services(merged(which));
      expect([all.migrate!.command, all.migrate!.entrypoint]).toEqual([undefined, undefined]);
      for (const name of ['caddy', 'app', 'cron', ...(which === 'test' ? ['postgres', 'storage'] : [])]) {
        expect(all[name]!.profiles).toBeUndefined();
        expect(Object.keys((all[name]!.depends_on ?? {}) as YamlMap)).not.toContain('migrate');
      }
      expect(all.app!.depends_on).toEqual(which === 'test' ? { postgres: { condition: 'service_healthy' }, storage: { condition: 'service_healthy' } } : undefined);
      expect(all.caddy!.depends_on).toEqual({ app: { condition: 'service_healthy' } });
      expect(all.cron!.depends_on).toEqual({ app: { condition: 'service_healthy' } });
      expect(all.cron!.command).toEqual(['cron']);
      expect(JSON.stringify(all)).not.toMatch(/db:(deploy|cutover|migrate)|drizzle/);
    }
  });

  it('share no project, volume or setting that names a file between test and production', () => {
    const names = (which: string) => {
      const file = withSetup(which);
      /* The images and the store's address are compose.yaml's, the same names for both. */
      const settings = [...JSON.stringify(file).matchAll(/\$\{(RE0_[A-Z0-9_]+|PADDLE_[A-Z_]+)/g)].map((match) => match[1]!).filter((name) => !/^RE0_((APP|MIGRATE)_IMAGE|S3_[A-Z]+)$/.test(name));
      return new Set([String(file.name), ...Object.values(file.volumes as Record<string, YamlMap>).map(({ name }) => String(name)), ...settings]);
    };
    const test = names('test');
    const production = names('production');
    expect([...production].filter((name) => test.has(name))).toEqual([]);
    expect([...test].filter((name) => name.endsWith('STORAGE_SETUP_SECRETS_DIR'))).toHaveLength(1);
    expect([...production].filter((name) => name.endsWith('STORAGE_SETUP_SECRETS_DIR'))).toHaveLength(0);
  });

  it('keep the storage setup to its own files and network', () => {
    for (const which of ['test']) {
      const setup = services(withSetup(which))['storage-setup']!;
      expect(setup).toMatchObject({ user: '10001:10001', networks: ['storage'], read_only: 'true', cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'], restart: 'no', profiles: ['storage'], depends_on: { storage: { condition: 'service_healthy' } } });
      expect((setup.volumes as YamlMap[]).map((volume) => volume.target)).toEqual(['/storage', '/run/secrets/re0']);
      expect(setup.ports).toBeUndefined();
    }
  });
});

describe('Postgres', () => {
  const SCRIPT = 'deploy/postgres/10-accounts.sh';
  const MARK = 're0 accounts ready, version 1';

  it('is healthy only with exactly the mark that setup makes last', () => {
    const { healthcheck } = services(merged('test')).postgres as { healthcheck: YamlMap };
    const [kind, test] = healthcheck.test as string[];
    expect(kind).toBe('CMD-SHELL');
    /* `$$` is Compose's way to write `$`. */
    expect(test!.replaceAll('$$', '$')).toBe(
      `pg_isready -q -h 127.0.0.1 -U postgres -d re0 && test "$(psql -XqAt -U postgres -d re0 -c "select shobj_description(oid, 'pg_database') from pg_database where datname = current_database()")" = "${MARK}"`,
    );
    const statements = read(SCRIPT).slice(read(SCRIPT).indexOf("<<'SQL'\n") + 8, read(SCRIPT).lastIndexOf('\nSQL')).trim().split('\n');
    expect(statements.at(-1)).toBe(`comment on database re0 is '${MARK}';`);
    expect(statements.filter((line) => line.startsWith('comment'))).toHaveLength(1);
  });

  describe('setup script', () => {
    let bin: string;
    let secrets: string;
    const SECRET = 'zq9fake';
    /* Stands in for psql: says how it was called, and what it was given. */
    beforeAll(() => {
      bin = stubFolder('re0-psql-', 'psql', `#!/bin/sh
echo "args: $*"
printf 'owner=[%s] app=[%s]\\n' "$RE0_OWNER_PASSWORD" "$RE0_APP_PASSWORD"
cat
exit "\${PSQL_STATUS:-0}"
`);
    });
    afterAll(() => rmSync(bin, { recursive: true, force: true }));
    /** A folder with all three passwords, under the test's own folder. */
    let folders = 0;
    function secretsFolder() {
      const folder = join(secrets, `set-${++folders}`);
      mkdirSync(folder);
      for (const name of ['SUPERUSER', 'OWNER', 'APP']) writeFileSync(join(folder, `${name}_PASSWORD`), `${SECRET} ${name} $x'"\\`);
      return folder;
    }
    beforeEach(() => {
      secrets = mkdtempSync(join(tmpdir(), 're0-postgres-'));
      for (const name of ['SUPERUSER', 'OWNER', 'APP']) writeFileSync(join(secrets, `${name}_PASSWORD`), `${SECRET} ${name} $x'"\\`);
    });
    afterEach(() => rmSync(secrets, { recursive: true, force: true }));

    function run(env: Record<string, string> = {}) {
      const all = { PATH: `${bin}:${process.env.PATH}`, RE0_POSTGRES_SECRETS_PATH: secrets, ...env };
      const result = spawnSync('/bin/bash', [SCRIPT], { env: all as unknown as NodeJS.ProcessEnv, encoding: 'utf8' });
      return { status: result.status, output: result.stdout + result.stderr };
    }
    /** As run, without blocking, so that a test's runs go at the same time. */
    function runAsync(env: Record<string, string> = {}): Promise<{ status: number | null; output: string }> {
      const all = { PATH: `${bin}:${process.env.PATH}`, RE0_POSTGRES_SECRETS_PATH: secrets, ...env };
      return new Promise((resolve, reject) => {
        const child = spawn('/bin/bash', [SCRIPT], { env: all as unknown as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
        child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
        child.on('error', reject);
        child.on('close', (status) => resolve({ status, output: stdout + stderr }));
      });
    }

    it('makes everything in one transaction, with the passwords exactly as they are and in no command line', () => {
      const { status, output } = run();
      expect(status).toBe(0);
      const [args, given, ...sql] = output.split('\n');
      expect(args).toBe('args: -v ON_ERROR_STOP=1 --no-psqlrc --quiet --single-transaction --username postgres --dbname re0 --file -');
      expect(given).toBe(`owner=[${SECRET} OWNER $x'"\\] app=[${SECRET} APP $x'"\\]`);
      const text = sql.join('\n');
      expect(text).toContain('\\getenv owner_password RE0_OWNER_PASSWORD\n\\getenv app_password RE0_APP_PASSWORD\n');
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain('`');
      expect(text.match(/^create role .*$/gm)).toEqual(["create role re0_owner login password :'owner_password';", "create role re0_app login password :'app_password';"]);
      expect(text).not.toMatch(/superuser|createdb|createrole|bypassrls/i);
    });

    it('fails when psql does', () => {
      expect(run({ PSQL_STATUS: '3' }).status).toBe(3);
    });

    it.each(['SUPERUSER', 'OWNER', 'APP'])('never starts psql unless the %s password can be passed on exactly', async (name) => {
      /* Each case in a folder of its own, all run at the same time. */
      const cases: [RegExp, (path: string) => void][] = [
        ...['\n', '\n\n', '\r\n', '\t', 'é', '\x7f'].map((end): [RegExp, (path: string) => void] => [/printable ASCII/, (path) => writeFileSync(path, `${SECRET}${end}`)]),
        [/printable ASCII/, (path) => writeFileSync(path, `${SECRET}\nsecond`)],
        [/has a NUL/, (path) => writeFileSync(path, `${SECRET}\0`)],
        [/is empty/, (path) => writeFileSync(path, '')],
        [/unreadable/, (path) => (writeFileSync(path, SECRET), chmodSync(path, 0o000))],
        [/is missing/, (path) => rmSync(path)],
      ];
      const folders = cases.map(([, make]) => {
        const folder = secretsFolder();
        make(join(folder, `${name}_PASSWORD`));
        return folder;
      });
      const results = await Promise.all(folders.map((folder) => runAsync({ RE0_POSTGRES_SECRETS_PATH: folder })));
      for (const [at, [reason]] of cases.entries()) {
        const { status, output } = results[at]!;
        expect(output).toMatch(reason);
        expect(output).not.toContain(SECRET);
        expect(output).not.toContain('args:');
        expect(status).toBe(1);
      }
      chmodSync(join(folders[cases.length - 2]!, `${name}_PASSWORD`), 0o600);
    });
  });
});

describe('storage policies', () => {
  const BUCKET = 'arn:aws:s3:::re0-files';
  const policy = (bucket: string[], objects: string[], denied: object[] = []) => ({
    Version: '2012-10-17',
    Statement: [
      { Effect: 'Allow', Action: bucket, Resource: [BUCKET] },
      { Effect: 'Allow', Action: objects, Resource: [`${BUCKET}/*`] },
      ...denied,
      /* No account can make itself a temporary login. On its own: RustFS refuses it beside S3 actions. */
      { Effect: 'Deny', Action: ['sts:AssumeRole'] },
    ],
  });
  const PARTS = ['s3:AbortMultipartUpload', 's3:ListMultipartUploadParts'];

  it('are exactly these, and no others', () => {
    const files = Object.fromEntries(readdirSync('deploy/storage/policies').map((name) => [name, JSON.parse(read(join('deploy/storage/policies', name))) as unknown]));
    expect(files).toEqual({
      're0-app.json': policy(['s3:ListBucket', 's3:ListBucketMultipartUploads'], ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', ...PARTS]),
      're0-copy.json': policy(['s3:ListBucket', 's3:ListBucketMultipartUploads'], ['s3:GetObject', 's3:PutObject', ...PARTS]),
      /* Identity images never go into a file backup: the backup account cannot read them (privacy policy). */
      're0-backup.json': policy(['s3:ListBucket'], ['s3:GetObject'], [{ Effect: 'Deny', Action: ['s3:GetObject'], Resource: [`${BUCKET}/kyc/*`] }]),
    });
  });

  it('close the bucket to the public in all four ways', () => {
    expect(JSON.parse(read('deploy/storage/public-access-block.json'))).toEqual({ block_public_acls: true, block_public_policy: true, ignore_public_acls: true, restrict_public_buckets: true });
  });
});

describe('Dockerfile', () => {
  /** Each stage's instructions, with continued lines joined. */
  function stages() {
    const result = new Map<string, { from: string; lines: string[] }>();
    let current: { from: string; lines: string[] } | undefined;
    for (const line of code('Dockerfile').replace(/\\\n\s*/g, '').split('\n').filter(Boolean)) {
      const stage = /^FROM (\S+) AS (\S+)$/.exec(line);
      if (stage) result.set(stage[2]!, (current = { from: stage[1]!, lines: [] }));
      else current!.lines.push(line);
    }
    return result;
  }

  it('builds from one pinned image, without arguments or secrets', () => {
    const all = stages();
    expect([...all].map(([name, { from }]) => [name, from.replace(DIGEST, '@digest')])).toEqual([
      ['base', 'node:24.23.0-trixie-slim@digest'],
      ['dependencies', 'base'],
      ['build', 'dependencies'],
      ['migrate', 'dependencies'],
      ['app', 'base'],
    ]);
    expect(all.get('base')!.from).toMatch(DIGEST);
    expect(code('Dockerfile')).not.toMatch(/^ARG |--mount=type=secret|db:(deploy|cutover|migrate)/m);
  });

  it('runs both images as 10001, and the app with its health check and stop signal', () => {
    const { lines: app } = stages().get('app')!;
    const { lines: migrate } = stages().get('migrate')!;
    for (const lines of [app, migrate]) expect(lines.filter((line) => line.startsWith('USER '))).toEqual(['USER 10001:10001']);
    const last = (lines: string[], word: string) => lines.filter((line) => line.startsWith(`${word} `));
    expect(last(app, 'ENTRYPOINT')).toEqual(['ENTRYPOINT ["node", "/app/deploy/entrypoint.mjs"]']);
    expect(last(app, 'CMD')).toEqual(['CMD ["app"]']);
    expect(last(app, 'STOPSIGNAL')).toEqual(['STOPSIGNAL SIGTERM']);
    expect(last(app, 'HEALTHCHECK')).toEqual(['HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 CMD ["node", "/app/deploy/healthcheck.mjs"]']);
    expect(read('deploy/docker/healthcheck.mjs')).toContain('/api/readyz`');
    expect(last(migrate, 'ENTRYPOINT')).toEqual(['ENTRYPOINT ["node", "/app/deploy/entrypoint.mjs", "migrate"]']);
    expect(last(migrate, 'CMD')).toEqual([]);
  });
});

describe('.dockerignore', () => {
  const RULES = read('.dockerignore').split('\n').filter((line) => line && !line.startsWith('#'));

  /** Docker's rules, for the patterns used here: a pattern covers what is below it, and the last one that matches wins. */
  const PATTERNS = RULES.map((rule) => {
    const pattern = rule.replace(/^!/, '');
    expect(pattern).toMatch(/^[A-Za-z0-9._*/-]+$/);
    const source = pattern
      .split('/')
      .map((part) => (part === '**' ? '**' : part.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*')))
      .join('/')
      .replace(/^\*\*\//, '(?:.*/)?');
    return { lets: rule.startsWith('!'), regexp: new RegExp(`^${source}(?:/.*)?$`) };
  });
  const sent = (path: string) => PATTERNS.reduce((result, { lets, regexp }) => (regexp.test(path) ? lets : result), true);

  it('lets in exactly these, and nothing back in after the exclusions', () => {
    expect(RULES[0]).toBe('*');
    const allowed = RULES.filter((rule) => rule.startsWith('!'));
    expect(allowed).toEqual(['!app', '!components', '!db', '!i18n', '!lib', '!public', '!scripts', '!video', '!deploy', '!deploy/docker', '!drizzle.config.ts', '!middleware.ts', '!next.config.mjs', '!package.json', '!package-lock.json', '!postcss.config.mjs', '!tsconfig.json', '!vercel.json']);
    const last = RULES.lastIndexOf(allowed.at(-1)!);
    for (const rule of RULES.slice(last + 1)) expect(rule).not.toMatch(/^!/);
  });

  it('leaves out environment files, keys, exports, notes and local state, wherever they are', () => {
    const names = ['.env', '.env.local', 'prod.env', 'users.csv', 'users.tsv', 'rows.ndjson', 'rows.jsonl', 'rows.parquet', 'rows.xls', 'rows.xlsx', 'export.zip', 'export.7z', 'export.tar', 'export.tar.gz', 'export.sql.gz', 'data.dump', 'data.bak', 'data.backup', 'data.db', 'data.sqlite', 'data.sqlite3', 'run.log', 'notes.md', 'server.pem', 'server.key', '.DS_Store', '.git/config', '.claude/settings.json', '.next/server/a.js', '.vercel/project.json', 'node_modules/a/index.js'];
    for (const directory of ['', 'app/', 'lib/infra/', 'db/migrations/', 'scripts/', 'deploy/docker/']) {
      for (const name of names) expect([directory + name, sent(directory + name)]).toEqual([directory + name, false]);
    }
    for (const path of ['README.md', 'AGENTS.md', 'docs/self-hosting.md', 'tests/unit/a.test.ts', 'deploy/compose.yaml', 'deploy/storage/setup.sh', 'pnpm-lock.yaml', 'scripts/reset-dev-database.mts', 'scripts/test-database.vitest.mts', 'secrets/key']) {
      expect([path, sent(path)]).toEqual([path, false]);
    }
  });

  it('sends every file of the app, its migrations and its scripts', () => {
    const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]));
    const all = ['app', 'components', 'db', 'i18n', 'lib', 'scripts', 'deploy/docker', ...(existsSync('public') ? ['public'] : [])].flatMap(files).filter((path) => !path.endsWith('.DS_Store') && path !== 'scripts/reset-dev-database.mts' && !path.endsWith('.vitest.mts'));
    expect(all.length).toBeGreaterThan(500);
    expect(all.filter((path) => !sent(path))).toEqual([]);
    for (const path of ['lib/infra/crypto/secrets.ts', 'deploy/docker/settings.mjs', 'db/migrations/meta/_journal.json', 'package-lock.json', 'next.config.mjs', 'middleware.ts', 'drizzle.config.ts', 'tsconfig.json', 'postcss.config.mjs']) {
      expect([path, existsSync(path), sent(path)]).toEqual([path, true, true]);
    }
  });

  it('every relative import in a file it sends points at a file it also sends', () => {
    // next build type-checks every .ts, .tsx and .mts in the image, so an import of a file left out fails the build.
    const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]));
    const roots = ['app', 'components', 'db', 'i18n', 'lib', 'scripts', ...(existsSync('public') ? ['public'] : [])];
    const sources = [...roots.flatMap(files), 'middleware.ts', 'drizzle.config.ts'].filter((path) => /\.(ts|tsx|mts)$/.test(path) && sent(path));
    expect(sources.length).toBeGreaterThan(500);
    const candidates = (target: string) => {
      const stem = target.replace(/\.(m?js|m?ts|tsx)$/, '');
      return [target, ...['.ts', '.tsx', '.mts', '.mjs', '.js', '.json', '/index.ts', '/index.tsx'].map((end) => stem + end)];
    };
    const missing: string[] = [];
    for (const path of sources) {
      const directory = path.split('/').slice(0, -1);
      for (const [, specifier] of read(path).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const parts = [...directory];
        for (const part of specifier!.split('/')) {
          if (part === '..') parts.pop();
          else if (part !== '.') parts.push(part);
        }
        const target = parts.join('/');
        const found = candidates(target).find((each) => existsSync(each));
        if (!found || !sent(found)) missing.push(`${path} -> ${specifier}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('Caddyfiles', () => {
  type Block = { words: string; body: Block[] };
  /** Directives and their blocks. Quoted text, backquotes and placeholders stay as they are. */
  function caddy(path: string): Block[] {
    const root: Block = { words: '', body: [] };
    const open = [root];
    for (const line of code(path).split('\n').map((each) => each.trim()).filter(Boolean)) {
      if (line === '}') {
        open.pop();
        expect(open.length).toBeGreaterThan(0);
      } else if (line === '{' || line.endsWith(' {')) {
        const block = { words: line.slice(0, -1).trim(), body: [] };
        open.at(-1)!.body.push(block);
        open.push(block);
      } else open.at(-1)!.body.push({ words: line, body: [] });
    }
    expect(open).toHaveLength(1);
    return root.body;
  }
  const words = (blocks: Block[]) => blocks.map((block) => block.words);
  const inside = (blocks: Block[], ...path: string[]): Block[] =>
    path.reduce((at, name) => {
      const found = at.filter((block) => block.words === name);
      expect([name, found.length]).toEqual([name, 1]);
      return found[0]!.body;
    }, blocks);
  const global = caddy('deploy/caddy/global.caddy');
  const common = caddy('deploy/caddy/common.caddy');

  it('have no admin API, trust no proxy, and check the host against the certificate', () => {
    expect(words(global)).toEqual(['admin off', 'persist_config off', 'grace_period 16m', 'log default', 'servers']);
    expect(words(inside(global, 'servers'))).toEqual(['timeouts', 'max_header_size 64KB', 'strict_sni_host on']);
    for (const path of ['global.caddy', 'common.caddy', 'production.Caddyfile', 'test.Caddyfile', 'www-0.caddy', 'www-1.caddy']) expect(code(`deploy/caddy/${path}`)).not.toMatch(/trusted_proxies|log_credentials|insecure|on_demand/);
  });

  it('filter every log line, and each rule is on its own field', () => {
    expect(words(inside(global, 'log default'))).toEqual(['output stdout', 'format filter']);
    expect(words(inside(global, 'log default', 'format filter'))).toEqual(['wrap json', 'fields']);
    expect(words(inside(global, 'log default', 'format filter', 'fields'))).toEqual(['request>headers delete', 'resp_headers delete', 'request>uri multi_regexp']);
    expect(words(inside(common, '(re0)'))).toContain('log');
  });

  it('log no query, share link or file name, however the address is written', () => {
    /* As Caddy applies them, in order; these patterns mean the same in Go and here. */
    const rules = words(inside(global, 'log default', 'format filter', 'fields', 'request>uri multi_regexp')).map((rule) => {
      const [, quoted, raw, replacement] = /^regexp (?:"([^"]*)"|`([^`]*)`) "([^"]*)"$/.exec(rule)!;
      return { pattern: new RegExp((quoted ?? raw!).replace('(?i)', ''), 'i'), replacement: replacement! };
    });
    const logged = (uri: string) => rules.reduce((text, { pattern, replacement }) => text.replace(pattern, replacement), uri);
    expect(rules).toHaveLength(3);
    const written = ['/a?token=MARK', '/s/MARK', '/S/MARK', '//s//MARK', '/en/s/MARK', '/./s/MARK', '/x/../s/MARK', '/s\\MARK', '/%73/MARK', '/s%2FMARK', '/en/%73/MARK', '/a%3Ftoken=MARK', '/api/share/MARK', '/zh/api/share/MARK', '/en//media//MARK?x=MARK', '/media/a/MARK.png#MARK'];
    for (const uri of written) expect([uri, logged(uri)]).toEqual([uri, expect.not.stringContaining('MARK')]);
    expect(logged('/en/explore?tab=posts')).toBe('/en/explore');
    expect(logged('/api/posts/123')).toBe('/api/posts/123');
  });

  it('close the health paths, limit bodies, and say where a visitor really is', () => {
    const site = inside(common, '(re0)');
    expect(words(site)).toEqual(['log', '@health path /api/livez /api/livez/* /api/readyz /api/readyz/*', 'respond @health 404', '@upload path /api/storage/upload', 'request_body @upload', '@small not path /api/storage/upload', 'request_body @small', 'reverse_proxy']);
    /* Uploads to S3 go through the app, which checks each ticket's own limit. */
    expect(words(inside(site, 'request_body @upload'))).toEqual(['max_size 110MB']);
    expect(words(inside(site, 'request_body @small'))).toEqual(['max_size 5MB']);
    const proxy = words(inside(site, 'reverse_proxy')).filter((word) => !/^(dynamic|lb_)/.test(word));
    expect(proxy[0]).toBe('header_up X-Real-IP {remote_host}');
    /* Nothing sets the three Caddy replaces by itself, and nothing puts one back. */
    expect(proxy.slice(1).filter((word) => word !== 'transport http')).toEqual(proxy.slice(1, -1));
    for (const word of proxy.slice(1, -1)) expect(word).toMatch(/^header_up -[A-Za-z*-]+$/);
    expect(proxy).not.toContain('flush_interval -1');
    expect(words(inside(common, 'http://127.0.0.1:2020'))).toEqual(['bind 127.0.0.1', 'respond 200']);
  });

  it('send each request to any app container, and retry only one that no app has taken', () => {
    const proxy = inside(common, '(re0)', 'reverse_proxy');
    /* Before the headers, and nothing between them. */
    expect(words(proxy).slice(0, 5)).toEqual(['dynamic a app 3000', 'lb_policy round_robin', 'lb_try_duration 30s', 'lb_try_interval 50ms', 'lb_retry_match expression `false`']);
    expect(words(proxy).filter((word) => /^(dynamic|lb_|to |health_|fail_duration|max_fails|unhealthy_)/.test(word))).toHaveLength(5);
    /* Docker's DNS gives every container of the service; Caddy asks again each second. */
    expect(words(inside(proxy, 'dynamic a app 3000'))).toEqual(['refresh 1s', 'versions ipv4']);
    /* A refused connection is always retried; nothing else is, not even a GET. */
    const seconds = (text: string) => Number(/(\d+)s$/.exec(text)![1]);
    const retry = seconds(words(proxy).find((word) => word.startsWith('lb_try_duration'))!);
    const dial = seconds(words(inside(proxy, 'transport http')).find((word) => word.startsWith('dial_timeout'))!);
    expect(retry).toBeGreaterThan(dial);
    /* Still no admin API: the new configuration is loaded with a signal. */
    expect(code('deploy/caddy/global.caddy')).toMatch(/^admin off$/m);
    expect(read('deploy/caddy/global.caddy')).toContain('kill -s\n# SIGUSR1 caddy');
  });

  it('keep their times, and Docker\'s, in an order that lets a request of 900 seconds finish once', () => {
    const seconds = (text: string) => [...text.matchAll(/(\d+)(m|s)/g)].reduce((sum, [, value, unit]) => sum + Number(value) * (unit === 'm' ? 60 : 1), 0);
    const transport = Object.fromEntries(words(inside(common, '(re0)', 'reverse_proxy', 'transport http')).map((word) => word.split(' ') as [string, string]));
    const header = seconds(transport.response_header_timeout!);
    expect(header).toBeGreaterThan(900);
    /* On a reused connection, the read limit has already run for as long as it was idle. */
    expect(seconds(transport.read_timeout!) - seconds(transport.keepalive!)).toBeGreaterThan(header);
    expect(Number(/KEEP_ALIVE_TIMEOUT=(\d+)/.exec(read('Dockerfile'))![1]) / 1000).toBeGreaterThan(seconds(transport.keepalive!));
    const grace = seconds(words(global).find((word) => word.startsWith('grace_period'))!);
    expect(grace).toBeGreaterThan(header);
    for (const which of WHICH) {
      const all = services(merged(which));
      expect(seconds(all.caddy!.stop_grace_period as string)).toBeGreaterThan(grace);
      expect(seconds(all.app!.stop_grace_period as string)).toBeGreaterThan(header);
    }
  });

  it('production: only its own host, and nothing over plain HTTP', () => {
    const site = caddy('deploy/caddy/production.Caddyfile');
    expect(words(site)).toEqual(['', 'import common.caddy', 'https://{$RE0_PRODUCTION_HOST}', 'import www-{$RE0_WWW_REDIRECT:0}.caddy', 'http://']);
    expect(words(inside(site, ''))).toEqual(['import global.caddy']);
    expect(words(inside(site, 'https://{$RE0_PRODUCTION_HOST}'))).toEqual(['@noindex expression `"{$RE0_NOINDEX:0}" != "0"`', 'header @noindex X-Robots-Tag "noindex, nofollow, noarchive"', 'import re0']);
    expect(words(inside(site, 'http://'))).toEqual(['abort']);
  });

  it('production: www. only with RE0_WWW_REDIRECT=1, and only to send it on with a 308', () => {
    expect(code('deploy/caddy/www-0.caddy').trim()).toBe('');
    const www = caddy('deploy/caddy/www-1.caddy');
    expect(words(www)).toEqual(['https://www.{$RE0_PRODUCTION_HOST}']);
    expect(words(inside(www, 'https://www.{$RE0_PRODUCTION_HOST}'))).toEqual(['redir https://{$RE0_PRODUCTION_HOST}{uri} 308']);
    /* Every other value names a file that isn't there, so Caddy refuses to start. */
    expect(readdirSync('deploy/caddy').filter((name) => name.startsWith('www-')).sort()).toEqual(['www-0.caddy', 'www-1.caddy']);
  });

  it('test: its own certificate, a sign-in before anything else, noindex, and no HSTS', () => {
    const site = caddy('deploy/caddy/test.Caddyfile');
    const host = 'https://{$RE0_TEST_HOST:re0-test.localhost}:{$RE0_TEST_PORT:8443}';
    expect(words(site)).toEqual(['', 'import common.caddy', host]);
    expect(words(inside(site, ''))).toEqual(['import global.caddy', 'auto_https disable_redirects', 'skip_install_trust']);
    expect(words(inside(site, host))).toEqual(['tls internal', 'header X-Robots-Tag "noindex, nofollow, noarchive"', 'header -Strict-Transport-Security', 'basic_auth', 'request_header -Authorization', 'import re0']);
    expect(words(inside(site, host, 'basic_auth'))).toEqual(['import /run/secrets/re0/SIGN_IN']);
    expect(code('deploy/caddy/production.Caddyfile') + code('deploy/caddy/common.caddy')).not.toContain('Strict-Transport-Security');
  });
});

describe('deploy/compose.sh', () => {
  let root: string;
  let settings: string;
  const IMAGES = `RE0_APP_IMAGE=registry.example/re0/app:1@sha256:${'a'.repeat(64)}\nRE0_MIGRATE_IMAGE=registry.example:5000/re0/migrate@sha256:${'0'.repeat(64)}\n`;

  let bin: string;
  /* Stands in for Docker: says what it was asked, and which settings reached it. */
  beforeAll(() => {
    bin = stubFolder('re0-docker-', 'docker', `#!/bin/sh
echo "ran: $*"
env | grep -E '^(COMPOSE|RE0|PADDLE|DOCKER)_'
exit 0
`);
  });
  afterAll(() => rmSync(bin, { recursive: true, force: true }));
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 're0-compose-'));
    settings = join(root, 'settings.env');
    writeFileSync(settings, IMAGES);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  type Ran = { status: number | null; stdout: string; stderr: string };
  /* Runs without blocking, so that a test's runs go at the same time rather than one after another. */
  function runWith(extra: Record<string, string>, ...args: string[]): Promise<Ran> {
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: root, COMPOSE_PROJECT_NAME: 're0-production', COMPOSE_PROFILES: 'storage', RE0_PRODUCTION_HOST: 'other', PADDLE_ENVIRONMENT: 'production', ...extra };
    return new Promise((resolve, reject) => {
      const child = spawn('sh', ['deploy/compose.sh', ...args], { env: env as unknown as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
  }
  const run = (...args: string[]) => runWith({}, ...args);
  /** A settings file of its own, so that runs going at the same time never share one. */
  let files = 0;
  function settingsWith(text: string) {
    const path = join(root, `settings-${++files}.env`);
    writeFileSync(path, text);
    return path;
  }
  function expectRefusal({ status, stdout, stderr }: Ran, reason: RegExp) {
    expect(stderr).toMatch(reason);
    expect(stderr).toMatch(/^refused: /);
    expect([status, stdout]).toEqual([1, '']);
  }

  it.each(WHICH)('%s: runs Compose for that deployment on this machine, and for nothing this shell has set', async (which) => {
    const { status, stdout, stderr } = await run(which, settings, 'up', '-d');
    expect(status).toBe(0);
    expect(stdout).toMatch(new RegExp(`^ran: compose --project-name re0-${which} --env-file \\S+ -f \\S+/compose\\.yaml -f \\S+/compose\\.${which}\\.yaml up -d\\nDOCKER_HOST=unix:///var/run/docker\\.sock\\n$`));
    expect(stderr).toBe('Docker server: unix:///var/run/docker.sock\n');
  });

  it('refuses without a deployment, a settings file or a command', async () => {
    const all = [[], ['staging', settings, 'up'], ['test'], ['test', join(root, 'none'), 'up'], ['test', settings], ['test', settings, 'storage-setup', 'x']];
    for (const result of await Promise.all(all.map((args) => run(...args)))) expectRefusal(result, /./);
  });

  it.each(['-p', '--project-name', '--project-name=other', '-f', '--file', '--env-file', '--profile', '--project-directory', '--'])('refuses %s before the command', async (option) => {
    for (const result of await Promise.all(WHICH.map((which) => run(which, settings, option, 'other', 'up')))) expectRefusal(result, /the command comes first/);
  });

  it.each(['DOCKER_CONTEXT', 'DOCKER_HOST', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'])('refuses %s, even empty', async (name) => {
    for (const result of await Promise.all(['other', ''].map((value) => runWith({ [name]: value }, 'test', settings, 'up')))) expectRefusal(result, new RegExp(`${name} is set`));
  });

  it('refuses a settings file that sets how Compose or Docker runs', async () => {
    const lines = ['COMPOSE_PROJECT_NAME=re0-production', 'COMPOSE_PROFILES=storage', '  export COMPOSE_FILE = x', 'DOCKER_HOST: tcp://other', 'COMPOSE_PROFILES:storage'];
    const runs = lines.flatMap((line) => WHICH.map((which) => run(which, settingsWith(`${IMAGES}${line}\n`), 'up')));
    for (const result of await Promise.all(runs)) expectRefusal(result, /may not set COMPOSE_ or DOCKER_/);
  });

  it('takes local images in test, and a tag or a whole digest, once each, in production', async () => {
    const [app, migrate] = IMAGES.trim().split('\n') as [string, string];
    const [local, tagged] = await Promise.all([
      run('test', settingsWith('RE0_APP_IMAGE=re0-app:test\nRE0_MIGRATE_IMAGE=re0-migrate:test\n'), 'up'),
      run('production', settingsWith(`RE0_APP_IMAGE=re0-app:47e28800\n${migrate}\n`), 'up'),
    ]);
    expect(local!.status).toBe(0);
    expect(tagged!.status).toBe(0);
    const bad = [
      'RE0_APP_IMAGE=re0-app',
      'RE0_APP_IMAGE=',
      '',
      app.slice(0, -1),
      `${app}0`,
      `${app} `,
      `${app}\r`,
      `${app} # comment`,
      app.replaceAll('a'.repeat(64), 'A'.repeat(64)),
      app.replace('sha256', 'sha512'),
      app.replace('=', '="') + '"',
      app.replace('=', ' = '),
      app.replace('=', ': '),
      `export ${app}`,
      `#${app}`,
      app.replace('registry', '${X}registry'),
      `${app}\n${app}`,
      `${app}\nexport RE0_APP_IMAGE=re0-app:test`,
      `${app}\n  RE0_APP_IMAGE: re0-app:test`,
    ];
    const results = await Promise.all(bad.map((line) => run('production', settingsWith(`${line}\n${migrate}\n`), 'up')));
    bad.forEach((line, at) => {
      const result = results[at]!;
      expect([line, result.status, result.stdout]).toEqual([line, 1, '']);
      expectRefusal(result, /RE0_APP_IMAGE/);
    });
    expectRefusal(await run('production', settingsWith(`${app}\nRE0_MIGRATE_IMAGE=re0-migrate:<commit>\n`), 'config'), /RE0_MIGRATE_IMAGE/);
  });

  it('never names a database or store of production\'s own, and adds the storage setup in test only when asked', async () => {
    const all = [['storage-setup'], ['up', '-d', 'storage'], ['start', 'storage'], ['run', '--rm', 'storage-setup'], ['pull', 'caddy', 'storage'], ['up', '-d', 'postgres']];
    const [setup, up, ...refused] = await Promise.all([run('test', settings, 'storage-setup'), run('test', settings, 'up'), ...all.map((args) => run('production', settings, ...args))]);
    for (const result of refused) expectRefusal(result, /uses the database and store that already exist/);
    expect(setup!.stdout).toMatch(/-f \S+\/compose\.storage\.yaml -f \S+\/compose\.storage\.test\.yaml run --rm storage-setup\n/);
    expect(up!.stdout).not.toContain('storage');
  });
});

describe('deploy/rollout.sh', () => {
  const IMAGES = `RE0_APP_IMAGE=re0-app:47e28800\nRE0_MIGRATE_IMAGE=re0-migrate:47e28800\n`;
  let bin: string;
  /*
   * Stands in for Docker, with the app's containers in files: `running`, and
   * `broken` for a new one that never became healthy. Compose's own options
   * are left out of the log; compose.sh's tests cover them.
   */
  beforeAll(() => {
    bin = stubFolder('re0-rollout-', 'docker', `#!/bin/sh
state="$HOME"
echo "$*" | sed 's/^compose --project-name [^ ]* --env-file [^ ]* -f [^ ]* -f [^ ]* /compose /' >> "$state/log"
echo "$DOCKER_HOST" >> "$state/hosts"
touch "$state/running" "$state/broken"
case "$*" in
  *' ps --quiet --status running app') cat "$state/running" ;;
  *' ps --all --quiet app') cat "$state/running" "$state/broken" ;;
  *' --no-recreate --scale '*)
    if [ -f "$state/fail" ]; then echo new1 > "$state/broken"; exit 1; fi
    echo new1 >> "$state/running" ;;
  *' up --detach --no-deps --wait --wait-timeout 300 app') echo first >> "$state/running" ;;
  'rm '*)
    for file in running broken; do grep -vx "$2" "$state/$file" > "$state/left" || true; mv "$state/left" "$state/$file"; done ;;
esac
exit 0
`);
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, 'sleep'), 0o755);
  });
  afterAll(() => rmSync(bin, { recursive: true, force: true }));

  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 're0-rollout-home-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  type Ran = { status: number | null; stdout: string; stderr: string; log: string[]; running: string[] };
  function rollout(state: { running?: string[]; fail?: boolean; settings?: string; env?: Record<string, string> }, ...args: string[]): Promise<Ran> {
    writeFileSync(join(home, 'running'), (state.running ?? []).map((id) => `${id}\n`).join(''));
    if (state.fail) writeFileSync(join(home, 'fail'), '');
    const settings = join(home, 'settings.env');
    writeFileSync(settings, state.settings ?? IMAGES);
    const env = { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...state.env };
    return new Promise((resolve, reject) => {
      const child = spawn('sh', ['deploy/rollout.sh', ...(args.length ? args : ['production', settings])], { env: env as unknown as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
      child.on('error', reject);
      child.on('close', (status) => {
        const lines = (name: string) => (existsSync(join(home, name)) ? read(join(home, name)).split('\n').filter(Boolean) : []);
        resolve({ status, stdout, stderr, log: lines('log'), running: lines('running') });
      });
    });
  }

  it('starts the new app beside the old, moves the scheduler, then lets the old one finish and removes it', async () => {
    const { status, log, running, stderr } = await rollout({ running: ['old1'] });
    expect([status, stderr]).toEqual([0, expect.stringContaining('done: one app, on the new image')]);
    expect(log).toEqual([
      'compose rm --force app',
      'compose ps --quiet --status running app',
      'compose up --detach --no-deps --no-recreate --scale app=2 --wait --wait-timeout 300 app',
      'compose ps --quiet --status running app',
      'compose up --detach --no-deps cron',
      /* No time of its own: Docker gives it the container's stop_grace_period. */
      'stop old1',
      'rm old1',
    ]);
    expect(running).toEqual(['new1']);
    expect(read(join(home, 'hosts')).trim().split('\n')).toEqual(Array(log.length).fill('unix:///var/run/docker.sock'));
    /* Never all of the app's containers at once, and never Caddy. */
    expect(log.join('\n')).not.toMatch(/compose (stop|down|restart|kill)|caddy|--force-recreate/);
  });

  it('replaces every app that was running', async () => {
    const { status, log, running } = await rollout({ running: ['old1', 'old2'] });
    expect(status).toBe(0);
    expect(log).toContain('compose up --detach --no-deps --no-recreate --scale app=3 --wait --wait-timeout 300 app');
    expect(log.slice(-4)).toEqual(['stop old1', 'rm old1', 'stop old2', 'rm old2']);
    expect(running).toEqual(['new1']);
  });

  it('removes a new app that is not healthy, and leaves the old one and the scheduler as they were', async () => {
    const { status, log, running, stderr } = await rollout({ running: ['old1'], fail: true });
    expect(status).toBe(1);
    expect(stderr).toContain('the new app is not healthy');
    expect(log.slice(3)).toEqual(['compose ps --all --quiet app', 'stop new1', 'rm new1']);
    expect(running).toEqual(['old1']);
  });

  it('starts one app when none is running', async () => {
    const { status, log, running } = await rollout({});
    expect(status).toBe(0);
    expect(log.slice(2)).toEqual(['compose up --detach --no-deps --wait --wait-timeout 300 app', 'compose up --detach --no-deps cron']);
    expect(running).toEqual(['first']);
  });

  it('refuses without a deployment or a settings file, or with more, and runs nothing compose.sh refuses', async () => {
    const missing = join(home, 'none');
    const runs = await Promise.all([
      rollout({}, 'staging', missing),
      rollout({}, 'production'),
      rollout({}, 'production', missing),
      rollout({}, 'production', 'deploy/test.env.example', 'app'),
      rollout({ env: { DOCKER_HOST: 'tcp://other' } }),
      rollout({ settings: 'RE0_APP_IMAGE=re0-app\n' }),
    ]);
    for (const { status, stdout, stderr, log } of runs) {
      expect([status, stdout, log]).toEqual([1, '', []]);
      expect(stderr).toMatch(/^(Docker server: .*\n)?refused: /);
    }
  });
});
