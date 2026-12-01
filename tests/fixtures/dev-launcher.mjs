/*
 * Runs the real launcher or migration command against a temporary database,
 * for tests of those scripts. No npm command uses it, and the normal commands
 * read nothing that could choose another database:
 *
 *   node tests/fixtures/dev-launcher.mjs dev <database> [options for npm run dev]
 *   node tests/fixtures/dev-launcher.mjs migrate <database> <backup folder>
 *
 * The database must be on the local re0-dev server and belong to re0_test,
 * and have a name that tests use. `re0` is always refused. Ports 3051 and 3052.
 */
import path from 'node:path';
import { command, LOCAL, StopError } from '../../scripts/dev/environment.mjs';
import { launch } from '../../scripts/dev/launch.mjs';
import { migrate } from '../../scripts/dev/migrate.mjs';

const [what, database, ...rest] = process.argv.slice(2);

await command(async () => {
  if (!/^(?:dev|test)_[a-z]+_[0-9a-f]{8}$|^own_[0-9a-f]+$/.test(database ?? '')) throw new StopError('Not a temporary database.', 2);
  const target = {
    ...LOCAL,
    database,
    /* Checked against the database itself before anything else uses it. */
    owner: 're0_test',
    user: 're0_test',
    url: `postgres://re0_test:re0_test@127.0.0.1:5432/${database}`,
    port: 3051,
    loginPort: 3052,
  };
  if (what === 'dev') return launch(target, rest);
  if (what === 'migrate' && rest.length === 1 && path.isAbsolute(rest[0])) return migrate({ ...target, backups: rest[0] }, []);
  throw new StopError('Use dev or migrate.', 2);
});
