/*
 * The stand-in docker's read-only answers (dev-fakes.mts): `context
 * inspect`, `inspect` and the queries with psql. The stand-in program uses
 * them, and so do tests that answer these calls in the test's own process,
 * which is far quicker than starting a program for each.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const TABLES = ['public one', 'public two', 'drizzle __drizzle_migrations'];

/** Records the call in `dir`, as the program does. */
function record(dir, args, env) {
  fs.appendFileSync(path.join(dir, 'calls.log'), 'docker ' + JSON.stringify(args) + '\n');
  fs.writeFileSync(path.join(dir, 'docker-env.json'), JSON.stringify(env));
}

/**
 * `{ code, stdout }` for a read-only call, or `{ code }` alone when the
 * program would stop with that code, or null for the rest (dump and restore).
 */
function readOnly(dir, all) {
  const at = (name) => path.join(dir, name);
  const config = JSON.parse(fs.readFileSync(at('config.json'), 'utf8'));
  const answer = (text, code = 0) => ({ code, stdout: text + '\n' });
  const count = (name) => {
    const n = (fs.existsSync(at(name)) ? Number(fs.readFileSync(at(name), 'utf8')) : 0) + 1;
    fs.writeFileSync(at(name), String(n));
    return n;
  };
  if (all[0] === 'context') return answer(config.dockerHost ?? 'unix:///made/up.sock');
  if (all[0] !== '--host' || all[1] !== 'unix:///made/up.sock') return { code: 90 };
  const args = all.slice(2);
  if (args[0] === 'inspect') {
    const found = config.containers[args.at(-1)];
    return found ? answer(JSON.stringify(found)) : { code: 1 };
  }
  if (args[0] !== 'exec' || !args.includes('re0-dev-pg')) return { code: 91 };
  if (!args.includes('psql')) return null;
  const text = args.at(-1);
  if (text.includes('pg_postmaster_start_time')) return answer(config.containerIdentity?.[count('identities')] ?? config.containerReal);
  if (text.includes('pg_database_size')) return answer(config.size ?? '1000');
  if (text.includes('pg_terminate_backend')) {
    if (config.dump !== 'ignores-end') fs.writeFileSync(at('ended'), text);
    return answer('t');
  }
  if (text.startsWith('select count(*) from pg_stat_activity')) return answer(config.dump === 'ignores-end' ? '1' : '0');
  if (text.includes('pg_class')) return answer(TABLES.join('\n'));
  return { code: 92 };
}

module.exports = { readOnly, record, TABLES };
