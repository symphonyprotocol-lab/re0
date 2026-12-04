/*
 * Runs the real launcher or migration command against a temporary database,
 * for tests of those scripts. No npm command uses it, and the normal commands
 * read nothing that could choose another database:
 *
 *   node tests/fixtures/dev-launcher.mjs dev <database> <folder> [options for npm run dev]
 *   node tests/fixtures/dev-launcher.mjs migrate <database> <folder>
 *
 * The database must be on the local re0-dev server and belong to re0_test,
 * and have a name that tests use. `re0` is always refused. The key, the
 * backups and the guard's log go in the folder, which must exist, be empty or
 * hold only an earlier test, and never be where the real ones are. Files go
 * in the tests' bucket, re0-test, with its own account (scripts/dev-storage.sh),
 * never in re0-files. Ports 3051 and 3052.
 */
import fs from 'node:fs';
import path from 'node:path';
import { command, LOCAL, StopError } from '../../scripts/dev/environment.mjs';
import { launch } from '../../scripts/dev/launch.mjs';
import { migrate } from '../../scripts/dev/migrate.mjs';

const [what, database, folder, ...rest] = process.argv.slice(2);

/** Whether one of these folders is the other, or is inside it. */
const inside = (dir, parent) => {
  const way = path.relative(parent, dir);
  return way === '' || (way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way));
};
const overlaps = (one, other) => inside(one, other) || inside(other, one);
const realOr = (dir) => (fs.existsSync(dir) ? fs.realpathSync(dir) : dir);

await command(async () => {
  if (!/^(?:dev|test)_[a-z]+_[0-9a-f]{8}$|^own_[0-9a-f]+$/.test(database ?? '')) throw new StopError('Not a temporary database.', 2);
  if (!folder || !path.isAbsolute(folder) || !fs.existsSync(folder)) throw new StopError('Not a folder for the test.', 2);
  const home = fs.realpathSync(folder);
  if ([LOCAL.home, LOCAL.checkout].some((dir) => overlaps(home, realOr(dir)))) throw new StopError('Not a folder for the test.', 2);
  const target = {
    ...LOCAL,
    database,
    /* Checked against the database itself before anything else uses it. */
    owner: 're0_test',
    user: 're0_test',
    url: `postgres://re0_test:re0_test@127.0.0.1:5432/${database}`,
    port: 3051,
    loginPort: 3052,
    storage: { ...LOCAL.storage, bucket: 're0-test', account: 'TEST' },
    home: path.join(home, 'shared'),
    backups: path.join(home, 'backups'),
    checkout: path.join(home, 'checkout'),
  };
  if (what === 'dev') return launch(target, rest);
  if (what === 'migrate') return migrate(target, rest);
  throw new StopError('Use dev or migrate.', 2);
});
