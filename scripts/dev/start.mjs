/*
 * `npm run dev`. The database and ports are fixed: no variable, file or option
 * changes them. The only caller that opens the guard's online list.
 */
import { command, LOCAL } from './environment.mjs';
import { launch } from './launch.mjs';

await command(() => launch(LOCAL, process.argv.slice(2), undefined, { online: true }));
