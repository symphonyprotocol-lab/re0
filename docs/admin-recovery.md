# Administrator recovery

`npm run admin:recovery` helps an administrator who cannot sign in. It can also freeze an account or
transfer ownership. It runs in a terminal against one database. The site cannot create recovery links;
it can only use one, at `/admin/recover`.

## Rules

- There is always at least one active owner. A command that would leave none is refused.
- Every command only shows a preview until `--apply` is added. It then asks for the database name, the
  account's email, the operator's name and a reason. If the account changed after the preview, nothing
  is changed.
- A link works once, for 15 minutes. Each account has at most one; a new one replaces the last. The
  database keeps only its digest, and the command shows the link once.
- Every step is recorded in the audit log. Each change is saved together with its record, or not at all.
  Every console page shows recent steps for 7 days (the latest 5), and the audit log has them all.

## Commands

| Command | What it does |
|---|---|
| `status` | Lists the administrators, open links, and how many active owners and frozen accounts there are. Changes nothing. |
| `reset` | Makes a link that sets a new password and authenticator for an active account. The current sign-in works until the recovery is completed. |
| `enable` | Makes a link that does the same for a disabled or frozen account and enables it. The account stays disabled until the recovery is completed. |
| `freeze` | Disables an active account, ends its sessions at once, and makes a link that enables it again. If the link expires, the account stays frozen; use `enable` to make another. |
| `cancel` | Cancels an account's link. A frozen account stays frozen. |
| `transfer` | Makes another active administrator the owner and the current owner an administrator. Ends both accounts' sessions and cancels their links. |

`reset`, `enable` and `freeze` take `--account=<email>` and `--site=<address>`, where the link opens.
`cancel` takes `--account`. `transfer` takes `--account=<owner>` and `--to=<email>`.

## Steps

1. Confirm the request and the person's identity, following the agreed procedure.
2. From a clean checkout of the released version, preview the change. Enter the direct (not pooled)
   database connection string once the hidden prompt appears. Never put it in the command, a file or an
   environment variable. The command does not read env files.

   ```
   npm run admin:recovery -- reset --account=admin@example.com --site=https://example.com
   ```

3. Check the database, account and effects in the preview. Run the command again with `--apply` and
   answer its questions. Never put passwords, codes or links in the reason.
4. Send the link privately, only to the account holder. Do not save it. If it may have reached anyone
   else, run `cancel`.
5. The account holder opens the link, sets a new password, adds the new authenticator and enters its
   code. This signs them out everywhere. They then sign in with the new password and the next code.
6. Run `status`, and check the steps in the audit log.

If the command says the change may or may not have been made, run `status` before trying again.

## Local practice

Use a database on this computer with made-up accounts, and a local `--site`:

```
DATABASE_WS_PROXY=127.0.0.1:5433/v2 npm run admin:recovery -- status
```

The site and the database must both be local, or neither. Practise transfers only on a test database.

## Releasing and rolling back

Release the migration and code before using the command. Before rolling back to a version without
recovery, run `status`. Recover every frozen account and cancel every open link first. Completed
recoveries stay in effect after a rollback.
