/*
 * `npm run db:studio` is off: Drizzle Studio's page comes from a website
 * (local.drizzle.studio), and that page would read the local database.
 */
console.error(`
Not started: Drizzle Studio opens a page from the internet that reads the database,
and local development does not use outside services. Look at the local database with:

  npm run db:psql
`);
process.exitCode = 1;
