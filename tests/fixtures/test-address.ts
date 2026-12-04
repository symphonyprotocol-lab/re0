/**
 * The tests only accept the databases made for them: the temporary one of a
 * local run, and CI's own, in GitHub Actions. first.ts calls
 * `checkTestAddress` before anything can connect.
 *
 * The addresses are compared as they are written, never parsed, so nothing
 * added to one or spelled another way gets through. Unset, the database
 * tests are skipped; set to anything else, even empty, the file fails. The
 * address is not in the error: it may hold a password.
 */

/** `test_run_` is scripts/test-database.mts's; the other words are for people's own runs on the same server. */
const LOCAL = /^postgres:\/\/re0_test:re0_test@127\.0\.0\.1:5432\/test_(run|discover|rees|account|public|migration|coordinator)_[0-9a-f]{8}$/;
/** The proxy a local run starts on this computer for its Neon tests, on a free port, for that run only. */
const LOCAL_PROXY = /^127\.0\.0\.1:([1-9]\d{3,4})\/v2$/;
const localProxy = (proxy: string | undefined) => {
  const port = Number(LOCAL_PROXY.exec(proxy ?? '')?.[1] ?? 0);
  return port >= 1024 && port <= 65535 && port !== 5432;
};

/** As in .github/workflows/test.yml. */
const CI = 'postgres://postgres:pw@127.0.0.1:5439/re0';
const CI_PROXY = '127.0.0.1:5440/v2';

export function isTestAddress(address: string, proxy: string | undefined, githubActions: string | undefined): boolean {
  return (LOCAL.test(address) && localProxy(proxy)) || (githubActions === 'true' && address === CI && proxy === CI_PROXY);
}

export function checkTestAddress(): void {
  const address = process.env.TEST_DATABASE_URL;
  if (address === undefined || isTestAddress(address, process.env.TEST_WS_PROXY, process.env.GITHUB_ACTIONS)) return;
  throw new Error('TEST_DATABASE_URL and TEST_WS_PROXY are not those of a test database. Run the tests with ./scripts/test-integration.sh, which makes one.');
}
