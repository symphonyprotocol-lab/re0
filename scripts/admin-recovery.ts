/**
 * Administrator recovery from a terminal (docs/admin-recovery.md): the only
 * code that issues recovery links, freezes an account or transfers
 * ownership. The site can only use a link that was issued here
 * (lib/services/admin-recovery.ts).
 *
 * `planRecovery` reads and checks, and changes nothing. `applyRecovery`
 * checks again with every administrator row locked and refuses if anything
 * differs from the plan. Each change and its audit rows share one
 * transaction, which must end with an active owner, and no administrator row
 * is ever deleted.
 *
 * `runRecoveryCommand` is the command itself, with its terminal and
 * connection passed in (scripts/admin-recovery-cli.mts). The connection
 * string is typed at a hidden prompt. It, and any error's own text, is never
 * printed; a link is printed once, after its transaction commits.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import type { NeonDatabase } from 'drizzle-orm/neon-serverless';
import * as schema from '@/db/schema';
import { ADMIN_RECOVERY_TTL_MINUTES } from '@/lib/constants';
import { randomToken } from '@/lib/infra/crypto/tokens';
import type { Tx } from '@/lib/infra/db';
import { audit } from '@/lib/services/admin';
import { recoveryDigest } from '@/lib/services/admin-recovery';

export type RecoveryDatabase = NeonDatabase<typeof schema>;

/** A refusal the operator can act on; its text is fixed, so it is safe to print. */
export class RecoveryRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecoveryRefused';
  }
}

/* ------------------------------------------------------------------ the plan */

export const RECOVERY_COMMANDS = ['reset', 'enable', 'freeze', 'cancel', 'transfer'] as const;
export type RecoveryCommand = (typeof RECOVERY_COMMANDS)[number];

export interface AccountState {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'administrator';
  status: 'active' | 'invited' | 'disabled' | 'frozen';
  /** The account's latest recovery, whose link may have expired. */
  recoveryId: string | null;
  /** Set while a link exists, expired or not. */
  linkExpiresAt: Date | null;
  linkOpen: boolean;
}

export interface RecoveryPlan {
  command: RecoveryCommand;
  account: AccountState;
  /** The new owner, for a transfer. */
  recipient: AccountState | null;
}

export async function administratorStates(executor: RecoveryDatabase | Tx, { lock = false } = {}): Promise<AccountState[]> {
  /* Owners first, the order the console locks rows in when it disables an administrator. */
  const query = executor.select().from(schema.administrator).orderBy(sql`${schema.administrator.role} = 'owner' desc`, schema.administrator.id).$dynamic();
  const accounts = await (lock ? query.for('update') : query);
  /* Read after the locks, so a link used or replaced meanwhile is seen. */
  const recoveries = await executor
    .select({ row: schema.adminRecovery, open: sql<boolean>`${schema.adminRecovery.tokenDigest} is not null and ${schema.adminRecovery.expiresAt} > clock_timestamp()` })
    .from(schema.adminRecovery);
  const byAccount = new Map(recoveries.map((recovery) => [recovery.row.administratorId, recovery]));
  return accounts.map((account) => {
    const recovery = byAccount.get(account.id);
    return {
      id: account.id,
      name: account.name,
      email: account.email,
      role: account.role,
      status: account.disabledAt ? (recovery?.row.frozenAt ? 'frozen' : 'disabled') : account.passwordHash === '' ? 'invited' : 'active',
      recoveryId: recovery?.row.recoveryId ?? null,
      linkExpiresAt: recovery?.row.tokenDigest ? recovery.row.expiresAt : null,
      linkOpen: recovery?.open ?? false,
    };
  });
}

function plan(states: AccountState[], command: RecoveryCommand, email: string, recipientEmail: string | null): RecoveryPlan {
  const account = states.find((state) => state.email === email);
  if (!account) throw new RecoveryRefused('no administrator has the email given as --account');
  const { status } = account;
  switch (command) {
    case 'reset':
      if (status === 'invited') throw new RecoveryRefused('this account has not been activated; the owner can make a new activation link in the console');
      if (status !== 'active') throw new RecoveryRefused('this account is disabled; use enable');
      break;
    case 'enable':
      if (status !== 'disabled' && status !== 'frozen') throw new RecoveryRefused('this account is not disabled');
      break;
    case 'freeze':
      if (status !== 'active') throw new RecoveryRefused('only an active account can be frozen');
      if (!states.some((state) => state.id !== account.id && state.role === 'owner' && state.status === 'active')) {
        throw new RecoveryRefused('there must always be an active owner, and freezing this account would leave none; transfer ownership first, or use reset');
      }
      break;
    case 'cancel':
      if (!account.linkExpiresAt) throw new RecoveryRefused('this account has no recovery link');
      break;
    case 'transfer': {
      const recipient = states.find((state) => state.email === recipientEmail);
      if (!recipient) throw new RecoveryRefused('no administrator has the email given as --to');
      if (account.role !== 'owner') throw new RecoveryRefused('--account is not an owner');
      if (recipient.role === 'owner') throw new RecoveryRefused('--to is already an owner');
      if (recipient.status !== 'active') throw new RecoveryRefused('--to must be an active administrator');
      return { command, account, recipient };
    }
  }
  return { command, account, recipient: null };
}

export async function planRecovery(database: RecoveryDatabase | Tx, command: RecoveryCommand, email: string, recipientEmail: string | null = null): Promise<RecoveryPlan> {
  return plan(await administratorStates(database), command, email, recipientEmail);
}

/* ----------------------------------------------------------------- the change */

export interface RecoveryNote {
  operator: string;
  reason: string;
}

export interface IssuedLink {
  /** Shown once by the command; the database holds only its digest. */
  token: string;
  expiresAt: Date;
}

const fingerprint = (state: AccountState | null) => state && JSON.stringify([state.id, state.email, state.role, state.status, state.recoveryId, state.linkExpiresAt?.getTime() ?? null]);

async function endSessions(tx: Tx, ids: string[]): Promise<number> {
  return (await tx.delete(schema.adminSession).where(inArray(schema.adminSession.administratorId, ids)).returning({ id: schema.adminSession.id })).length;
}

/** Cancels the accounts' links. A frozen account keeps its row, which says it is frozen. */
async function cancelLinks(tx: Tx, ids: string[]): Promise<void> {
  await tx.delete(schema.adminRecovery).where(sql`${inArray(schema.adminRecovery.administratorId, ids)} and ${schema.adminRecovery.frozenAt} is null`);
  await tx.update(schema.adminRecovery).set({ tokenDigest: null }).where(inArray(schema.adminRecovery.administratorId, ids));
}

async function issueLink(tx: Tx, account: AccountState, kind: 'reset' | 'enable', frozen: boolean, note: RecoveryNote, recoveryId: string): Promise<IssuedLink> {
  const token = randomToken();
  const values = {
    recoveryId,
    kind,
    tokenDigest: await recoveryDigest(token),
    /* The database's clock, not this computer's. */
    expiresAt: sql<Date>`clock_timestamp() + ${sql.raw(`interval '${ADMIN_RECOVERY_TTL_MINUTES} minutes'`)}`,
    frozenAt: frozen ? sql<Date>`coalesce((select r.frozen_at from admin_recovery r where r.administrator_id = ${account.id}::uuid), now())` : null,
    createdAt: sql<Date>`now()`,
  };
  const [issued] = await tx
    .insert(schema.adminRecovery)
    .values({ administratorId: account.id, ...values })
    .onConflictDoUpdate({ target: schema.adminRecovery.administratorId, set: values })
    .returning({ expiresAt: schema.adminRecovery.expiresAt });
  await audit(tx, {
    administratorId: null,
    action: 'admin.recovery.issue',
    target: account.id,
    before: { email: account.email, role: account.role, status: account.status, replacedRecovery: account.linkExpiresAt ? account.recoveryId : null },
    after: { email: account.email, kind, recovery: recoveryId, expiresAt: issued!.expiresAt.toISOString(), ...note },
  });
  return { token, expiresAt: issued!.expiresAt };
}

/** Makes the planned change, or refuses if any account in it changed since the plan. Returns the link, if there is one. */
export async function applyRecovery(database: RecoveryDatabase, planned: RecoveryPlan, note: RecoveryNote): Promise<IssuedLink | null> {
  return database.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '10s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('re0:admin-recovery'))`);
    const current = plan(await administratorStates(tx, { lock: true }), planned.command, planned.account.email, planned.recipient?.email ?? null);
    if (fingerprint(current.account) !== fingerprint(planned.account) || fingerprint(current.recipient) !== fingerprint(planned.recipient)) {
      throw new RecoveryRefused('the account changed since the preview; nothing was changed, preview it again');
    }
    const { account, recipient } = current;
    let link: IssuedLink | null = null;
    switch (current.command) {
      case 'reset':
        link = await issueLink(tx, account, 'reset', false, note, crypto.randomUUID());
        break;
      case 'enable':
        link = await issueLink(tx, account, 'enable', account.status === 'frozen', note, crypto.randomUUID());
        break;
      case 'freeze': {
        const recoveryId = crypto.randomUUID();
        await tx.update(schema.administrator).set({ disabledAt: sql`now()` }).where(eq(schema.administrator.id, account.id));
        const sessionsEnded = await endSessions(tx, [account.id]);
        await audit(tx, {
          administratorId: null,
          action: 'admin.recovery.freeze',
          target: account.id,
          before: { email: account.email, role: account.role, status: account.status },
          after: { email: account.email, status: 'frozen', recovery: recoveryId, sessionsEnded, ...note },
        });
        link = await issueLink(tx, account, 'enable', true, note, recoveryId);
        break;
      }
      case 'cancel':
        await cancelLinks(tx, [account.id]);
        await audit(tx, {
          administratorId: null,
          action: 'admin.recovery.cancel',
          target: account.id,
          before: { email: account.email, status: account.status, expiresAt: account.linkExpiresAt!.toISOString() },
          after: { email: account.email, recovery: account.recoveryId, ...note },
        });
        break;
      case 'transfer': {
        const ids = [account.id, recipient!.id];
        await tx.update(schema.administrator).set({ role: 'administrator' }).where(eq(schema.administrator.id, account.id));
        await tx.update(schema.administrator).set({ role: 'owner' }).where(eq(schema.administrator.id, recipient!.id));
        const sessionsEnded = await endSessions(tx, ids);
        const cancelledRecoveries = [account, recipient!].flatMap((state) => (state.linkExpiresAt ? [state.recoveryId] : []));
        await cancelLinks(tx, ids);
        await audit(tx, {
          administratorId: null,
          action: 'admin.recovery.transfer',
          target: recipient!.id,
          before: { owner: account.email, email: recipient!.email, role: 'administrator' },
          after: { email: recipient!.email, role: 'owner', previousOwner: account.email, previousOwnerRole: 'administrator', sessionsEnded, cancelledRecoveries, ...note },
        });
        break;
      }
    }
    if (current.command === 'freeze' || current.command === 'transfer') {
      const owners = (await administratorStates(tx)).filter((state) => state.role === 'owner' && state.status === 'active');
      if (owners.length === 0) throw new RecoveryRefused('there must always be an active owner; nothing was changed');
    }
    return link;
  });
}

/* ---------------------------------------------------------------- the command */

export interface Terminal {
  print(line: string): void;
  ask(question: string): Promise<string>;
  /** Nothing typed is shown. */
  askHidden(question: string): Promise<string>;
}

export interface Connection {
  database: RecoveryDatabase;
  close(): Promise<void>;
}

const USAGE = `usage: npm run admin:recovery -- <command> [options]

  status                                     list administrators, frozen accounts and open links
  reset    --account=<email> --site=<url>    link to set a new password and authenticator
  enable   --account=<email> --site=<url>    the same for a disabled or frozen account, and enable it
  freeze   --account=<email> --site=<url>    disable the account now, and make a link that enables it
  cancel   --account=<email>                 cancel the account's link
  transfer --account=<owner> --to=<email>    make another administrator the owner

Every command only previews until --apply is added.`;

export interface RecoveryArguments {
  command: RecoveryCommand | 'status';
  account: string;
  to: string | null;
  site: URL | null;
  apply: boolean;
}

/** Never repeats what was typed: it may be something that should not be shown. */
export function parseArguments(args: string[]): RecoveryArguments {
  const [command, ...rest] = args;
  if (command !== 'status' && !(RECOVERY_COMMANDS as readonly string[]).includes(command ?? '')) throw new RecoveryRefused(USAGE);
  const options = new Map<string, string>();
  for (const arg of rest) {
    const match = /^--(account|to|site)=(.+)$/s.exec(arg) ?? /^--(apply)()$/.exec(arg);
    if (!match || options.has(match[1]!)) throw new RecoveryRefused(`an option is not known or is repeated\n\n${USAGE}`);
    options.set(match[1]!, match[2]!.trim());
  }
  const name = command as RecoveryArguments['command'];
  const needed = name === 'status' ? [] : name === 'transfer' ? ['account', 'to'] : name === 'cancel' ? ['account'] : ['account', 'site'];
  const allowed = name === 'status' ? needed : [...needed, 'apply'];
  if (needed.some((option) => !options.get(option)) || [...options.keys()].some((option) => !allowed.includes(option))) {
    throw new RecoveryRefused(`${name} takes ${needed.length ? needed.map((option) => `--${option}`).join(' and ') : 'no options'}\n\n${USAGE}`);
  }
  let site: URL | null = null;
  const raw = options.get('site');
  if (raw) {
    site = URL.canParse(raw) ? new URL(raw) : null;
    if (!site || !['http:', 'https:'].includes(site.protocol) || site.username || site.password || site.pathname !== '/' || site.search || site.hash) {
      throw new RecoveryRefused('--site must be the site address only, such as https://example.com');
    }
  }
  return { command: name, account: options.get('account')?.toLowerCase() ?? '', to: options.get('to')?.toLowerCase() ?? null, site, apply: options.has('apply') };
}

const isLoopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

export interface Target {
  url: string;
  /** What the operator types to confirm: `<Neon endpoint>/<database>`, or host, port and database. */
  name: string;
  local: boolean;
}

export function parseTarget(input: string): Target {
  const url = input.trim();
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (!parsed || !['postgres:', 'postgresql:'].includes(parsed.protocol) || parsed.pathname.length < 2) {
    throw new RecoveryRefused('that is not a Postgres connection string');
  }
  if (isLoopback(parsed.hostname)) return { url, name: `${parsed.host}${parsed.pathname}`, local: true };
  const endpoint = parsed.hostname.split('.')[0]!;
  if (!endpoint.startsWith('ep-') || !parsed.hostname.endsWith('.neon.tech')) throw new RecoveryRefused('the database must be a Neon endpoint or on this computer');
  if (endpoint.endsWith('-pooler')) throw new RecoveryRefused("use Neon's direct connection string, not the pooled one");
  return { url, name: `${endpoint}${parsed.pathname}`, local: false };
}

/** Goes into the audit record: one plain line, with nothing in it that looks like a credential. */
export function cleanNote(input: string, min: number, max: number, target: Target): string {
  const note = input.replace(/\p{C}+/gu, ' ').replace(/\s+/g, ' ').trim();
  if ([...note].length < min || [...note].length > max) throw new RecoveryRefused(`use ${min} to ${max} characters`);
  const password = new URL(target.url).password;
  const secrets = [password, decodeURIComponent(password)].filter(Boolean);
  if (note.includes('://') || /[A-Za-z0-9_+/=-]{24,}/.test(note) || secrets.some((secret) => note.includes(secret))) {
    throw new RecoveryRefused('this looks like it contains a link, key or password; leave those out');
  }
  return note;
}

const EFFECTS: Record<RecoveryCommand, string[]> = {
  reset: ['make a recovery link; any earlier link for this account stops working', 'the current sign-in keeps working until the recovery is completed'],
  enable: ['make a recovery link; any earlier link for this account stops working', 'the account stays disabled until the recovery is completed'],
  freeze: [
    'disable the account and end its sessions now',
    'make a recovery link; any earlier link for this account stops working',
    'the account stays disabled until a recovery is completed, even if this link expires',
  ],
  cancel: ["cancel the account's recovery link", 'a frozen account stays frozen'],
  transfer: ['make --to the owner and --account an administrator', "end both accounts' sessions and cancel their recovery links"],
};

function describeAccount(state: AccountState): string {
  const link = state.linkExpiresAt ? `, recovery link ${state.linkOpen ? `open until ${state.linkExpiresAt.toISOString()}` : 'expired'}` : '';
  /* Names and emails are typed by people; control characters never reach the terminal. */
  return `${state.email} (${state.name}): ${state.role}, ${state.status}${link}`.replace(/\p{C}/gu, '');
}

/** The Postgres error code, wherever the driver put it. Never the error's own text, which can hold the query and its values. */
function errorCode(error: unknown): string | null {
  for (let at: unknown = error, depth = 0; at && typeof at === 'object' && depth < 5; at = (at as { cause?: unknown }).cause, depth += 1) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return null;
}

/** Runs the command and answers its exit code. */
export async function runRecoveryCommand(args: string[], terminal: Terminal, connect: (target: Target) => Promise<Connection>): Promise<number> {
  let connection: Connection | null = null;
  let applying = false;
  try {
    const options = parseArguments(args);
    const target = parseTarget(await terminal.askHidden('Direct database connection string (hidden): '));
    if (options.site && target.local !== isLoopback(options.site.hostname)) throw new RecoveryRefused('--site and the database must both be on this computer, or neither');
    if (options.site && !target.local && options.site.protocol !== 'https:') throw new RecoveryRefused('--site must use https');
    terminal.print(`database: ${target.name}`);
    connection = await connect(target);

    if (options.command === 'status') {
      const states = await administratorStates(connection.database);
      for (const state of states) terminal.print(describeAccount(state));
      terminal.print(`active owners: ${states.filter((state) => state.role === 'owner' && state.status === 'active').length}`);
      terminal.print(`frozen accounts: ${states.filter((state) => state.status === 'frozen').length}`);
      return 0;
    }

    const planned = await planRecovery(connection.database, options.command, options.account, options.to);
    terminal.print(`command: ${planned.command}`);
    terminal.print(`account: ${describeAccount(planned.account)}`);
    if (planned.recipient) terminal.print(`new owner: ${describeAccount(planned.recipient)}`);
    if (options.site) terminal.print(`the link opens at: ${options.site.origin}`);
    terminal.print('this will:');
    for (const effect of EFFECTS[planned.command]) terminal.print(`  - ${effect}`);
    if (!options.apply) {
      terminal.print('preview only: nothing was changed. Add --apply to continue.');
      return 0;
    }

    terminal.print('');
    if ((await terminal.ask(`Type the database name shown above: `)).trim() !== target.name) throw new RecoveryRefused('the database name does not match; nothing was changed');
    if ((await terminal.ask("Type the account's email: ")).trim().toLowerCase() !== planned.account.email) throw new RecoveryRefused('the account does not match; nothing was changed');
    if (planned.recipient && (await terminal.ask("Type the new owner's email: ")).trim().toLowerCase() !== planned.recipient.email) {
      throw new RecoveryRefused('the new owner does not match; nothing was changed');
    }
    const operator = cleanNote(await terminal.ask('Your name, for the audit record: '), 2, 60, target);
    const reason = cleanNote(await terminal.ask('Reason, for the audit record (no passwords, codes or links): '), 10, 300, target);

    applying = true;
    const link = await applyRecovery(connection.database, planned, { operator, reason });
    applying = false;
    terminal.print(`${planned.command}: done`);
    if (link && options.site) {
      terminal.print(`One-time recovery link, shown only now, valid until ${link.expiresAt.toISOString()}:`);
      terminal.print(`${options.site.origin}/admin/recover#${link.token}`);
    }
    return 0;
  } catch (error) {
    if (error instanceof RecoveryRefused) {
      terminal.print(`refused: ${error.message}`);
      return 1;
    }
    const code = errorCode(error);
    if (code === '42P01') terminal.print('failed: this database does not have the recovery table yet');
    else terminal.print(`failed: ${connection ? 'the database command did not finish' : 'could not connect to the database'}${code ? ` (${code})` : ''}`);
    if (applying) terminal.print('The change may or may not have been made. Run status before trying again.');
    return 1;
  } finally {
    await connection?.close().catch(() => undefined);
  }
}
