/*
 * The local secrets. Every checkout uses the same database, so they share one
 * file beside its backups, not in a checkout. It is made once and never
 * replaced: what is encrypted with its key opens only with that key.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { privateDir, StopError } from './environment.mjs';

const NAMES = ['AUTH_SECRET', 'ADMIN_SECRET_KEY', 'E2E_LOGIN_SECRET'];
export const NEW_KEY = '--new-local-key';

const there = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;

function flush(file) {
  const fd = fs.openSync(file, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** The saved secrets. It never changes the file or its folder, and no message has anything from the file. */
function read(file) {
  const folder = fs.lstatSync(path.dirname(file));
  const stat = fs.lstatSync(file);
  if (!folder.isDirectory() || folder.uid !== process.getuid() || (folder.mode & 0o077) !== 0) {
    throw new StopError(`Not started: ${path.dirname(file)} must be a folder that only you can use (chmod 700).`);
  }
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
    throw new StopError(`Not started: ${file} must be a normal file that only you can read (chmod 600).`);
  }
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* Not the parser's own message: it quotes the file. */
  }
  if (!saved || NAMES.some((name) => typeof saved[name] !== 'string' || !/^[0-9a-f]{64}$/.test(saved[name]))) {
    throw new StopError(`Not started: ${file} is damaged. It was not changed. Restore it, and keep the damaged file.`);
  }
  return Object.fromEntries(NAMES.map((name) => [name, saved[name]]));
}

/** Makes the file, complete and on disk before it has its name. False when another start made it first. */
function make(file) {
  const dir = privateDir(path.dirname(file));
  const part = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.part`;
  const made = Object.fromEntries(NAMES.map((name) => [name, randomBytes(32).toString('hex')]));
  fs.writeFileSync(part, `${JSON.stringify(made, null, 2)}\n`, { mode: 0o600, flag: 'wx', flush: true });
  try {
    /* link() never replaces a file. */
    fs.linkSync(part, file);
    flush(dir);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  } finally {
    fs.unlinkSync(part);
    flush(dir);
  }
}

/**
 * `countSealed` answers how many values in the database were made with a key,
 * and is called only when there is no file, before anything is made. If it
 * fails, that is the same as finding some.
 */
export async function loadSecrets(target, { newKey, countSealed, say = console.log }) {
  const file = path.join(target.home, 'secrets.json');
  const earlier = path.join(target.checkout, 'secrets.json');
  if (there(file)) {
    if (newKey) throw new StopError(`Not started: ${NEW_KEY} is only for when there is no key, and ${file} already exists. Nothing was changed.`, 2);
    const secrets = read(file);
    if (there(earlier)) say(`Note: ${earlier} is not used (${file} is). Keep it as long as any data may need its key.`);
    return secrets;
  }
  if (there(earlier)) {
    throw new StopError(`Not started: this checkout has its own key file, and there is none that all checkouts share. Nothing was changed. Choose one:

  - If the database's data was encrypted with this checkout's key, move its file, keeping it
    readable only by you:
      ${earlier}
    to:
      ${file}
  - If not, keep it somewhere safe outside the checkout, then start again.`);
  }

  let sealed = null;
  try {
    sealed = await countSealed();
  } catch (error) {
    /* The answer came from another database or server: no option allows that. */
    if (error.always) throw error;
  }
  if (sealed !== 0 && !newKey) {
    throw new StopError(`Not started: ${file} is missing, and ${sealed === null ? 'the check for data encrypted with an earlier key did not finish' : 'the local database has data made with an earlier key'}. Nothing was changed.

  - If you have the file that goes with this data, put it back (chmod 600).
  - Otherwise you can start with a new key. The earlier values will not open. They stay as
    they are until you save a replacement, and that loses the earlier value for good:

      npm run dev -- ${NEW_KEY}`);
  }
  const made = make(file);
  const secrets = read(file);
  say(made
    ? `Made a new local key: ${file}\nKeep a copy of this file somewhere safe. It is NOT in the database backups, and data encrypted with it opens only with it.`
    : `Another start made ${file} at the same time. Using that one.`);
  return secrets;
}
