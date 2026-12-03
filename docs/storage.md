# File storage

`STORAGE_DRIVER` chooses where uploaded files are kept. The rules are in `lib/infra/storage-settings.ts`.

| `STORAGE_DRIVER` | Store |
| --- | --- |
| unset, or `vercel` | Vercel Blob, private store, with `BLOB_READ_WRITE_TOKEN` |
| `s3` | an S3-compatible store, with the settings below. **Reads only so far** |

Anything else, an empty value too, is an error when storage is first used. Nothing ever falls back from one store to the other.

## Read-only

`STORAGE_READ_ONLY=true` refuses every change to files, with either driver. Unset or `false` is off; any other value, an empty one too, is an error. Give the store's account read-only rights as well: the setting doesn't replace them.

Each of these stops before it contacts the store or changes the database:

- upload tickets (`/api/upload-token`, `/api/billing/kyc/upload`), after the sign-in check and before the rate limit;
- `purge-uploads`, `purge-trash`, `purge-kyc-files` and `abandon-exports`, including the parts that don't touch files;
- cancelling an old video export;
- every write and delete in `blob.ts` and `blob-access.ts`, a delete of nothing too.

The routes answer 503 with `storage_read_only`. A scheduler must treat that as a failed run. Nothing else in the database becomes read-only: for example, knowledge can still go to the trash, and viewing a Vercel identity link still writes its audit row.

## With `s3`

Every setting is required, except `S3_ALLOW_HTTP`:

| Setting | |
| --- | --- |
| `S3_ENDPOINT` | `https://host[:port]`, with no user, path or query |
| `S3_REGION` | the region requests are signed for, such as `us-east-1` |
| `S3_BUCKET` | 3 to 63 lower-case letters, digits or hyphens. The bucket must be private |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | printable ASCII without spaces (no line break at the end) |
| `S3_FORCE_PATH_STYLE` | `true` for `https://host/bucket/key`, `false` for `https://bucket.host/key` |
| `S3_ALLOW_HTTP` | `true` allows an `http://` endpoint, only for a private host: a name without dots, `*.internal`, or a loopback or private address. Unset or `false` requires HTTPS |

The host check is only about how the name is written, not what it resolves to. The network must keep the store private. Over HTTP, anyone on that network can read the files as they pass.

`AWS_*` variables, `~/.aws` files, metadata services and other AWS credentials are never used. `lib/infra/s3.ts` sets every option the SDK would otherwise look up. Check its list when upgrading `@aws-sdk/client-s3`, which is pinned for that reason.

### What works

- Reads, sizes, types and listings, through the same functions as with Vercel Blob. Pathnames are used exactly as stored.
- Access checks, caching and download names, which the routes decide.
- Ranges on knowledge files: 206, or 416 with `Content-Range: bytes */<size>`. A header that isn't one valid range is ignored.

### What doesn't

These are refused whether or not storage is read-only, with the error `storage_unsupported`:

- uploads, writes, deletes and the jobs listed above;
- **links to identity files.** No audit row is written, and there is never a link straight to the bucket.

### Errors

A file is missing (404) only when the store answers `NoSuchKey`. S3 can answer `AccessDenied` for a missing file when the account may not list the bucket, and that is an error here, not a missing file. A missing bucket, a 404 without a code, a timeout, or an answer whose length or range doesn't add up is also an error. Nothing that fails is taken for a missing file.

`/media`, the knowledge file route and the identity file route answer errors with a 503 (`storage_unavailable`), which isn't cached. Without `BLOB_READ_WRITE_TOKEN`, Vercel Blob mode does the same. Errors give at most a status and a known code, never a key, link or pathname.

### Limits

| | |
| --- | --- |
| Answer headers, retry included | 20 seconds |
| The store stops sending | 30 seconds |
| Nothing reads the stream | 120 seconds |
| Connections | at most 100 to the store for each loaded copy of the module |

A read also ends when the client disconnects.

## Tests

`tests/unit/storage-*.test.ts` run the real SDK against a small listener inside the test process (`tests/fixtures/fake-s3.ts`). It answers as S3's documentation says, and doesn't check signatures. It can't show that a particular store works, so check that store itself before using it.
