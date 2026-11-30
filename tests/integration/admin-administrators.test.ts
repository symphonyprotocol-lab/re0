/**
 * Administrator management is the owner's (review M9): inviting, disabling
 * and re-issuing enrolment links are refused for anyone else in the service
 * itself, whatever the route passes. A re-issued link voids the previous one
 * and is audited. Enrolling enables the account and writes its audit row
 * together, or does neither. Routes run with a real console session;
 * only Next's request context is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { ADMIN_INVITE_TTL_MS } from '@/lib/constants';
import { ADMIN_SESSION_COOKIE } from '@/lib/http/cookies';
import { TEST_DATABASE_URL, uniqueName } from './setup';
import { consoleAdministrator } from '../fixtures/console-administrator';

const request = vi.hoisted(() => ({ token: '' }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (request.token && name === ADMIN_SESSION_COOKIE ? { value: request.token } : undefined) }),
  headers: async () => new Headers(),
}));

const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

const admin = await import('@/lib/services/admin');
const administrators = await import('@/lib/services/admin-administrators');
const administratorRoute = await import('@/app/api/admin/administrators/[id]/route');
const enrolRoute = await import('@/app/api/admin/auth/enrol/route');
const { db, schema } = await import('@/lib/infra/db');
const { totpCounter } = await import('@/lib/domain/totp');
const { legacySeal } = await import('../fixtures/legacy-seal');

/** RFC 6238, computed independently of the code under test. */
async function code(secret: string, at = new Date()): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  let counter = totpCounter(at);
  const message = new Uint8Array(8);
  for (let i = 7; i >= 0; i -= 1) {
    message[i] = counter & 255;
    counter = Math.floor(counter / 256);
  }
  const key = await crypto.subtle.importKey('raw', new Uint8Array(bytes), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = digest[19]! & 15;
  const binary = ((digest[offset]! & 127) << 24) | (digest[offset + 1]! << 16) | (digest[offset + 2]! << 8) | digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

async function newAdministrator(role: 'owner' | 'administrator', fields: Partial<typeof schema.administrator.$inferInsert> = {}): Promise<string> {
  const [row] = await db()
    .insert(schema.administrator)
    .values({ name: role, email: `${uniqueName(role)}@example.test`, role, passwordHash: 'x', totpSecretCipher: 'x', ...fields })
    .returning({ id: schema.administrator.id });
  return row!.id;
}

const auditRows = (action: string, target: string) =>
  db().select().from(schema.adminAudit).where(and(eq(schema.adminAudit.action, action), eq(schema.adminAudit.target, target)));

async function administratorRow(id: string) {
  const [row] = await db().select().from(schema.administrator).where(eq(schema.administrator.id, id));
  return row!;
}

const PASSWORD = 'correct horse battery';

/** An invited administrator and everything their enrolment form would send. */
async function pendingEnrolment() {
  const owner = await newAdministrator('owner');
  const email = `${uniqueName('invitee')}@example.test`;
  const { id, token } = await administrators.inviteAdministrator(owner, { name: 'Invitee', email });
  const { secret, sealedSecret } = (await administrators.enrolmentChallenge(token))!;
  return { id, email, token, secret, input: { token, password: PASSWORD, sealedSecret, code: await code(secret) } };
}

const post = (path: string, payload: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost', host: 'localhost' },
    body: JSON.stringify(payload),
  });

describeWithDb('administrator management', () => {
  it('refuses inviting, disabling and re-issuing to an administrator who is not the owner', async () => {
    const owner = await newAdministrator('owner');
    const plain = await newAdministrator('administrator');
    const other = await newAdministrator('administrator');
    await expect(administrators.inviteAdministrator(plain, { name: 'Friend', email: `${uniqueName('friend')}@example.test` })).rejects.toMatchObject({ code: 'owner_only' });
    await expect(administrators.disableAdministrator(plain, other)).rejects.toMatchObject({ code: 'owner_only' });

    const { id } = await administrators.inviteAdministrator(owner, { name: 'Invitee', email: `${uniqueName('invitee')}@example.test` });
    await expect(administrators.reissueInvite(plain, id)).rejects.toMatchObject({ code: 'owner_only' });
    expect(await auditRows('admin.invite.reissue', id)).toHaveLength(0);

    /* A disabled owner holds no authority either. */
    const formerOwner = await newAdministrator('owner', { disabledAt: new Date() });
    await expect(administrators.disableAdministrator(formerOwner, other)).rejects.toMatchObject({ code: 'owner_only' });

    await administrators.disableAdministrator(owner, other);
    expect((await administrators.listAdministrators(await consoleAdministrator())).find((row) => row.id === other)!.status).toBe('disabled');
  });

  it('rotates the link on re-issue, voiding the previous one, and audits it', async () => {
    const owner = await newAdministrator('owner');
    const { id, token: first } = await administrators.inviteAdministrator(owner, { name: 'Invitee', email: `${uniqueName('invitee')}@example.test` });
    expect(await administrators.enrolmentChallenge(first)).not.toBeNull();

    const second = await administrators.reissueInvite(owner, id);
    expect(await administrators.enrolmentChallenge(first)).toBeNull();
    const challenge = await administrators.enrolmentChallenge(second);
    expect(challenge).not.toBeNull();
    const audit = await auditRows('admin.invite.reissue', id);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.administratorId).toBe(owner);

    /* The old link cannot enrol even with a challenge minted from the new one. */
    const totp = await code(challenge!.secret);
    await expect(administrators.acceptInvite({ token: first, password: 'correct horse battery', sealedSecret: challenge!.sealedSecret, code: totp })).rejects.toMatchObject({ code: 'invite_invalid' });
    await administrators.acceptInvite({ token: second, password: 'correct horse battery', sealedSecret: challenge!.sealedSecret, code: totp });
    const [row] = await db().select().from(schema.administrator).where(eq(schema.administrator.id, id));
    expect(row!.inviteNonce).toBeNull();
    await expect(administrators.reissueInvite(owner, id)).rejects.toMatchObject({ code: 'stale' });
  });

  it('refuses re-issuing to everyone but an active, enrolled owner, and leaves the link alone', async () => {
    const owner = await newAdministrator('owner');
    const inviter = await newAdministrator('administrator');
    const invitee = await newAdministrator('administrator', { passwordHash: '', totpSecretCipher: '', createdBy: inviter });
    const link = await administrators.reissueInvite(owner, invitee);
    const before = await administratorRow(invitee);

    const refused = {
      inviter,
      bystander: await newAdministrator('administrator'),
      'disabled inviter': await newAdministrator('administrator', { disabledAt: new Date() }),
      'unenrolled administrator': await newAdministrator('administrator', { passwordHash: '', totpSecretCipher: '' }),
      'disabled owner': await newAdministrator('owner', { disabledAt: new Date() }),
      'unenrolled owner': await newAdministrator('owner', { passwordHash: '', totpSecretCipher: '' }),
      invitee,
      unknown: crypto.randomUUID(),
    };
    for (const [who, actor] of Object.entries(refused)) {
      /* Having sent the invitation makes no difference. */
      if (actor !== invitee && who !== 'unknown') await db().update(schema.administrator).set({ createdBy: actor }).where(eq(schema.administrator.id, invitee));
      await expect(administrators.reissueInvite(actor, invitee), who).rejects.toMatchObject({ code: 'owner_only' });
      expect((await administratorRow(invitee)).inviteNonce, who).toBe(before.inviteNonce);
    }
    expect(await auditRows('admin.invite.reissue', invitee)).toHaveLength(1);
    expect(await administrators.enrolmentChallenge(link)).not.toBeNull();
  });

  it('re-issues only for a pending administrator', async () => {
    const owner = await newAdministrator('owner');
    const enrolled = await newAdministrator('administrator');
    const { id: disabled, token } = await administrators.inviteAdministrator(owner, { name: 'Invitee', email: `${uniqueName('invitee')}@example.test` });
    await administrators.disableAdministrator(owner, disabled);
    for (const id of [enrolled, disabled]) {
      await expect(administrators.reissueInvite(owner, id)).rejects.toMatchObject({ code: 'stale' });
      expect(await auditRows('admin.invite.reissue', id)).toHaveLength(0);
    }
    expect(await administrators.enrolmentChallenge(token)).toBeNull();
    await expect(administrators.reissueInvite(owner, crypto.randomUUID())).rejects.toMatchObject({ code: 'not_found' });
  });

  it('keeps a link issued earlier working until it is rotated or expires', async () => {
    const owner = await newAdministrator('owner');
    const inviter = await newAdministrator('administrator');
    /* Invited by a plain administrator: the link is neither cancelled nor renewed on its own. */
    const invitee = await newAdministrator('administrator', { passwordHash: '', totpSecretCipher: '', createdBy: inviter });
    const now = new Date();
    const legacy = await legacySeal({ purpose: 'admin-invite', id: invitee, expiresAt: now.getTime() + 60_000 });
    expect(await administrators.enrolmentChallenge(legacy, now)).not.toBeNull();
    expect(await administrators.enrolmentChallenge(legacy, new Date(now.getTime() + 60_000))).toBeNull();

    const link = await administrators.reissueInvite(owner, invitee, now);
    expect(await administrators.enrolmentChallenge(legacy, now)).toBeNull();
    expect(await administrators.enrolmentChallenge(link, new Date(now.getTime() + ADMIN_INVITE_TTL_MS - 1))).toMatchObject({ name: 'administrator' });
    const expired = new Date(now.getTime() + ADMIN_INVITE_TTL_MS);
    expect(await administrators.enrolmentChallenge(link, expired)).toBeNull();
    await expect(administrators.acceptInvite({ token: link, password: PASSWORD, sealedSecret: 'x', code: '000000' }, expired)).rejects.toMatchObject({ code: 'invite_invalid' });
    expect((await administratorRow(invitee)).passwordHash).toBe('');
    expect(await auditRows('admin.enrol', invitee)).toHaveLength(0);
  });
});

describeWithDb('enrolment', () => {
  it('writes exactly one audit row, by the invitee, without any credential', async () => {
    const { id, email, token, input, secret } = await pendingEnrolment();
    const nonce = (await administratorRow(id)).inviteNonce!;
    await administrators.acceptInvite(input);

    const rows = await auditRows('admin.enrol', id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      administratorId: id,
      before: { email, status: 'invited' },
      after: { email, role: 'administrator', status: 'active' },
    });
    const enrolled = await administratorRow(id);
    /* Everything recorded about this account, the invitation included. */
    const recorded = JSON.stringify([...(await auditRows('admin.create', id)), ...rows]);
    for (const value of [PASSWORD, secret, input.code, token, nonce, input.sealedSecret, enrolled.passwordHash, enrolled.totpSecretCipher]) {
      expect(value).not.toBe('');
      expect(recorded).not.toContain(value);
    }

    /* The used link neither enrols nor records again. */
    await expect(administrators.acceptInvite(input)).rejects.toMatchObject({ code: 'invite_invalid' });
    expect(await auditRows('admin.enrol', id)).toHaveLength(1);
    expect((await administratorRow(id)).passwordHash).toBe(enrolled.passwordHash);
  });

  it('records nothing for a refused password or code', async () => {
    const { id, input } = await pendingEnrolment();
    await expect(administrators.acceptInvite({ ...input, password: 'short' })).rejects.toMatchObject({ code: 'password' });
    await expect(administrators.acceptInvite({ ...input, code: 'not-a-code' })).rejects.toMatchObject({ code: 'totp' });
    expect((await administratorRow(id)).passwordHash).toBe('');
    expect(await auditRows('admin.enrol', id)).toHaveLength(0);
  });

  it('lets one of two simultaneous attempts through', async () => {
    const { id, input } = await pendingEnrolment();
    const results = await Promise.allSettled([administrators.acceptInvite(input), administrators.acceptInvite({ ...input, password: `${PASSWORD} two` })]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'invite_invalid' } });
    expect(await auditRows('admin.enrol', id)).toHaveLength(1);
  });

  it('leaves the account pending, and its link usable, when the audit row is refused', async () => {
    const { id, token, input } = await pendingEnrolment();
    const before = await administratorRow(id);
    await db().execute(sql.raw(`create function refuse_enrol_record() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$`));
    await db().execute(sql.raw(`create trigger refuse_enrol_record before insert on admin_audit for each row when (new.action = 'admin.enrol') execute function refuse_enrol_record()`));
    try {
      await expect(enrolRoute.POST(post('/api/admin/auth/enrol', input))).rejects.toThrow();
    } finally {
      await db().execute(sql.raw('drop trigger refuse_enrol_record on admin_audit'));
      await db().execute(sql.raw('drop function refuse_enrol_record()'));
    }
    expect(await administratorRow(id)).toEqual(before);
    expect(await auditRows('admin.enrol', id)).toHaveLength(0);
    expect(await db().select().from(schema.adminSession).where(eq(schema.adminSession.administratorId, id))).toHaveLength(0);
    expect(await administrators.enrolmentChallenge(token)).not.toBeNull();

    const response = await enrolRoute.POST(post('/api/admin/auth/enrol', input));
    expect(response.status).toBe(200);
    expect(response.cookies.get(ADMIN_SESSION_COOKIE)?.value).toBeTruthy();
    expect(await auditRows('admin.enrol', id)).toHaveLength(1);
  });

  it('is found in the audit log by its filter and its label, and links to the administrators', async () => {
    const { id, input } = await pendingEnrolment();
    await administrators.acceptInvite(input);
    const { listAudit } = await import('@/lib/services/admin-audit');
    const { auditView } = await import('@/lib/domain/admin-lists');
    const { auditTargetHref } = await import('@/components/admin/audit-kit');
    const found = await listAudit(await consoleAdministrator(), auditView({ action: 'admin.enrol', q: id }));
    expect(found.items.map((row) => row.target)).toEqual([id]);
    for (const q of ['管理员启用账号', 'administrator enrolment']) {
      const labelled = await listAudit(await consoleAdministrator(), auditView({ q, size: '100' }));
      expect(labelled.items.length).toBeGreaterThan(0);
      expect(new Set(labelled.items.map((row) => row.action))).toEqual(new Set(['admin.enrol']));
    }
    expect(auditTargetHref('admin.enrol', id)).toBe('/admin/administrators');
  });
});

describeWithDb('the re-issue route', () => {
  beforeEach(() => {
    request.token = '';
  });

  const reissue = (id: string) => administratorRoute.POST(post(`/api/admin/administrators/${id}`, { action: 'link' }), { params: Promise.resolve({ id }) });

  it('answers a fresh link to the owner only', async () => {
    const owner = await newAdministrator('owner');
    const inviter = await newAdministrator('administrator');
    const invitee = await newAdministrator('administrator', { passwordHash: '', totpSecretCipher: '', createdBy: inviter });

    expect((await reissue(invitee)).status).toBe(401);
    request.token = (await admin.openAdminSession(inviter)).token;
    const refused = await reissue(invitee);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'owner_only' });
    expect((await administratorRow(invitee)).inviteNonce).toBeNull();

    request.token = (await admin.openAdminSession(owner)).token;
    const answer = await reissue(invitee);
    expect(answer.status).toBe(200);
    const { link } = (await answer.json()) as { link: string };
    expect(await administrators.enrolmentChallenge(new URL(link).searchParams.get('invite')!)).not.toBeNull();
  });
});

const { CSV_MAX_ROWS, listOrCsv } = await import('@/lib/http/admin-lists');
const { usersView } = await import('@/lib/domain/admin-lists');

describeWithDb('console exports', () => {
  it('audits every CSV export with its row count and filters', async () => {
    const reviewer = await newAdministrator('administrator');
    const request = new Request('http://localhost/api/admin/users?format=csv&status=disabled');
    const csv = { name: 'users' as const, headers: ['ID'], row: (item: { id: string }) => [item.id] };
    const response = await listOrCsv(request, { id: reviewer }, async () => ({ items: [{ id: 'a' }, { id: 'b' }], total: 2, page: 1, size: 20 }), csv, usersView({ status: 'disabled' }));
    expect(response.status).toBe(200);
    const rows = await db().select().from(schema.adminAudit).where(and(eq(schema.adminAudit.action, 'admin.export'), eq(schema.adminAudit.administratorId, reviewer)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ target: 'users', after: { rows: 2, query: { status: 'disabled', searched: false } } });
  });

  it('refuses an export past the row cap before loading it', async () => {
    const reviewer = await newAdministrator('administrator');
    let loadedAll = false;
    const response = await listOrCsv(
      new Request('http://localhost/api/admin/users?format=csv'),
      { id: reviewer },
      async (all) => {
        loadedAll ||= all;
        return { items: [], total: CSV_MAX_ROWS + 1, page: 1, size: 20 };
      },
      { name: 'users', headers: ['ID'], row: () => [] },
      usersView({}),
    );
    expect(response.status).toBe(413);
    expect(loadedAll).toBe(false);
  });
});

describeWithDb('sealed challenges are bound to their purpose', () => {
  it('does not take an enrolment challenge as the first-run TOTP secret', async () => {
    const owner = await newAdministrator('owner');
    const { token } = await administrators.inviteAdministrator(owner, { name: 'Invitee', email: `${uniqueName('invitee')}@example.test` });
    const challenge = await administrators.enrolmentChallenge(token);
    await expect(
      admin.bootstrapFirstAdministrator({ name: 'X', email: `${uniqueName('x')}@example.test`, password: 'correct horse battery', sealedSecret: challenge!.sealedSecret, code: await code(challenge!.secret) }),
    ).rejects.toMatchObject({ code: 'totp' });
  });
});

describeWithDb('console read services need an administrator', () => {
  it('refuses a disabled or unenrolled administrator row', async () => {
    const adminAudit = await import('@/lib/services/admin-audit');
    const { auditView } = await import('@/lib/domain/admin-lists');
    const id = await newAdministrator('administrator', { disabledAt: new Date() });
    const [disabled] = await db().select().from(schema.administrator).where(eq(schema.administrator.id, id));
    await expect(adminAudit.listAudit(disabled!, auditView({}))).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(administrators.listAdministrators({ ...disabled!, disabledAt: null, passwordHash: '' })).rejects.toMatchObject({ code: 'unauthorized' });
    expect((await adminAudit.listAudit({ ...disabled!, disabledAt: null }, auditView({}))).page).toBe(1);
  });
});
