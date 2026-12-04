/* `npm run dev`. The database and ports are fixed: no variable, file or option changes them. */
import { command, LOCAL } from './environment.mjs';
import { launch } from './launch.mjs';

await command(() => launch(LOCAL, process.argv.slice(2)));
