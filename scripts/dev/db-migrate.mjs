/* `npm run db:migrate`. The database is fixed: no variable, file or option changes it. */
import { command, LOCAL } from './environment.mjs';
import { migrate } from './migrate.mjs';

await command(() => migrate(LOCAL, process.argv.slice(2)));
