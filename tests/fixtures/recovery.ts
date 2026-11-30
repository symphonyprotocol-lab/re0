/** Made-up administrators, and recoveries of them, for the recovery tests. Import tests/integration/setup first. */
import { uniqueName } from '../integration/setup';
import { base32Decode, randomTotpSecret, totpCounter } from '@/lib/domain/totp';
import { sealCredential } from '@/lib/infra/crypto/credentials';
import { db, schema } from '@/lib/infra/db';
import * as admin from '@/lib/services/admin';
import * as recovery from '@/lib/services/admin-recovery';
import * as command from '../../scripts/admin-recovery';

export const OLD_PASSWORD = 'an old made-up password';
export const NEW_PASSWORD = 'a new made-up password';
export const NOTE = { operator: 'Test Operator', reason: 'Recovery practice with made-up accounts' };

/** RFC 6238, apart from the code under test. */
export async function code(secret: string, at = new Date()): Promise<string> {
  let counter = totpCounter(at);
  const message = new Uint8Array(8);
  for (let i = 7; i >= 0; i -= 1) {
    message[i] = counter & 255;
    counter = Math.floor(counter / 256);
  }
  const key = await crypto.subtle.importKey('raw', base32Decode(secret)!, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = digest[19]! & 15;
  const binary = ((digest[offset]! & 127) << 24) | (digest[offset + 1]! << 16) | (digest[offset + 2]! << 8) | digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

export async function account(role: 'owner' | 'administrator' = 'administrator', fields: Partial<typeof schema.administrator.$inferInsert> = {}) {
  const secret = randomTotpSecret();
  const [row] = await db()
    .insert(schema.administrator)
    .values({
      name: 'Made-up',
      email: `${uniqueName('recover').toLowerCase()}@example.test`,
      role,
      passwordHash: await admin.hashPassword(OLD_PASSWORD),
      totpSecretCipher: await sealCredential(secret, 'totp'),
      ...fields,
    })
    .returning();
  return { ...row!, secret };
}

export async function apply(name: (typeof command.RECOVERY_COMMANDS)[number], email: string, to: string | null = null) {
  return command.applyRecovery(db(), await command.planRecovery(db(), name, email, to), NOTE);
}
export const issue = async (name: 'reset' | 'enable' | 'freeze', email: string) => (await apply(name, email))!.token;

export async function completion(token: string) {
  const challenge = await recovery.recoveryChallenge({ token });
  return { challenge, input: { token, password: NEW_PASSWORD, sealedSecret: challenge.sealedSecret, code: await code(challenge.secret) } };
}
