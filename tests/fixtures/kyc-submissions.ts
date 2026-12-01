/**
 * The identity submission switch for suites that submit identity details:
 * it is closed by default, so they open it first and leave it closed.
 */
import { afterAll, beforeAll } from 'vitest';
import { checkTestAddress } from './test-address';

checkTestAddress();

export async function resetKycSubmissions(open?: boolean): Promise<void> {
  const { db, schema } = await import('@/lib/infra/db');
  await db().delete(schema.kycSettings);
  if (open !== undefined) await db().insert(schema.kycSettings).values({ open });
}

export function withKycSubmissionsOpen(): void {
  beforeAll(async () => {
    if (process.env.TEST_DATABASE_URL) await resetKycSubmissions(true);
  });
  afterAll(async () => {
    if (process.env.TEST_DATABASE_URL) await resetKycSubmissions();
  });
}
