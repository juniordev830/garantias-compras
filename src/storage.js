import { constants } from 'node:fs';
import { open, rename, mkdir, unlink, rmdir, lstat, link } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { validateCatalog } from './catalog.js';
import { readStableBytes } from './stable-read.js';

const MAX_JSON_BYTES = 1_000_000;
const SCHEMA_VERSION = 1;

export function defaultCatalogPath() {
  return process.env.GX_WARRANTY_CATALOG ||
    join(homedir(), '.gx-garantias', 'compras.json');
}

function requireUnaliasedCatalog(stat) {
  // A path-based lock cannot coordinate two distinct hard-link names; moreover,
  // atomic replacement would leave the other name pointing at the old receipt bytes.
  if (stat.nlink !== 1 && stat.nlink !== 1n) throw new RangeError('catálogo possui links físicos; use uma cópia independente');
}

// JSON.parse accepts duplicate members (last value wins), which could silently
// discard earlier purchase or receipt data on rewrite. Scan the already parsed
// JSON lexically, comparing decoded keys within each object independently.
function requireUniqueJsonMembers(raw) {
  const scopes = [];
  for (let i = 0; i < raw.length; i++) {
    const character = raw[i];
    if (character === '{') scopes.push(new Set());
    else if (character === '[') scopes.push(null);
    else if (character === '}' || character === ']') scopes.pop();
    else if (character === '"') {
      const start = i++;
      while (raw[i] !== '"') {
        if (raw[i] === '\\') i++;
        i++;
      }
      let next = i + 1;
      while (/[ \t\r\n]/.test(raw[next] ?? '')) next++;
      if (raw[next] !== ':') continue;
      const key = JSON.parse(raw.slice(start, i + 1));
      const keys = scopes[scopes.length - 1];
      if (keys.has(key)) throw new RangeError('catálogo contém campos JSON duplicados');
      keys.add(key);
    }
  }
}

async function readCatalog(filename, { rejectUnknownFields = false, requireExisting = false, snapshot = false, requireSingleLink = false } = {}) {
  let before;
  try {
    before = await lstat(filename, { bigint: true });
  } catch (error) {
    if (error.code === 'ENOENT' && !requireExisting) return snapshot ? { purchases: [], bytes: null } : [];
    throw error;
  }
  if (!before.isFile()) throw new RangeError('catálogo deve ser um arquivo regular');
  if (requireSingleLink) requireUnaliasedCatalog(before);
  const file = await open(filename, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
  let bytes;
  try {
    const actual = await file.stat({ bigint: true });
    if (!actual.isFile() || actual.dev !== before.dev || actual.ino !== before.ino) {
      throw new RangeError('catálogo alterado durante abertura');
    }
    if (requireSingleLink) requireUnaliasedCatalog(actual);
    bytes = await readStableBytes(file, actual, MAX_JSON_BYTES);
  } finally {
    await file.close();
  }
  if (bytes.length > MAX_JSON_BYTES) throw new RangeError('arquivo do catálogo muito grande');
  let raw;
  try {
    // Keep the prior JSON behavior for a leading BOM; reject malformed bytes.
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new SyntaxError('catálogo contém UTF-8 inválido');
  }
  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new SyntaxError('catálogo não contém JSON válido');
  }
  requireUniqueJsonMembers(raw);
  if (!document || document.schemaVersion !== SCHEMA_VERSION || !Array.isArray(document.purchases)) {
    throw new RangeError('versão ou estrutura do catálogo inválida');
  }
  const purchases = validateCatalog(document.purchases);
  if (rejectUnknownFields && (
    Object.keys(document).some((key) => key !== 'schemaVersion' && key !== 'purchases') ||
    document.purchases.some((item, index) =>
      Object.keys(item).some((key) => !Object.hasOwn(purchases[index], key)))
  )) {
    throw new RangeError('catálogo contém campos desconhecidos; nenhuma alteração gravada');
  }
  return snapshot ? { purchases, bytes } : purchases;
}

export async function loadCatalog(filename = defaultCatalogPath()) {
  return readCatalog(filename);
}

// Validate the existing file for safe editing without creating or rewriting it.
export async function validateStoredCatalog(filename = defaultCatalogPath()) {
  return (await readCatalog(filename, { rejectUnknownFields: true, requireExisting: true, requireSingleLink: true })).length;
}

// Reject ambiguous parent traversal before resolve/mkdir can erase it. On POSIX
// a backslash is an ordinary filename character, not a directory separator.
function requireUnambiguousWritePath(filename) {
  const components = filename.split(sep === '\\' ? /[\\/]/ : '/');
  if (components.includes('..')) {
    throw new RangeError('caminho de edição não permite segmentos ..; indique o caminho direto do catálogo');
  }
}

async function ensureWritableCatalog(filename) {
  try {
    const existing = await lstat(filename);
    if (!existing.isFile()) throw new RangeError('catálogo deve ser um arquivo regular');
    requireUnaliasedCatalog(existing);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function saveCatalog(entries, filename = defaultCatalogPath()) {
  requireUnambiguousWritePath(filename);
  return writeCatalog(entries, filename);
}

function encodeCatalog(entries) {
  const purchases = validateCatalog(entries);
  const data = JSON.stringify({ schemaVersion: SCHEMA_VERSION, purchases }, null, 2) + '\n';
  if (Buffer.byteLength(data) > MAX_JSON_BYTES) {
    throw new RangeError('catálogo ultrapassa limite de 1 MB');
  }
  return data;
}

// Validate the would-be write without opening a lock or publishing a file.
export async function previewCatalogUpdate(change, filename = defaultCatalogPath()) {
  requireUnambiguousWritePath(filename);
  const purchases = await readCatalog(filename, { rejectUnknownFields: true, requireExisting: true, requireSingleLink: true });
  encodeCatalog(await change(purchases));
}

async function writeCatalog(entries, filename, original = undefined) {
  const data = encodeCatalog(entries);
  await mkdir(dirname(filename), { recursive: true, mode: 0o700 });
  await ensureWritableCatalog(filename);
  const temp = join(dirname(filename), '.warranty-' + randomUUID() + '.tmp');
  let created = false;
  try {
    const file = await open(temp, 'wx', 0o600);
    created = true;
    try {
      await file.writeFile(data, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    await ensureWritableCatalog(filename);
    if (original !== undefined) {
      const { bytes: current } = await readCatalog(filename, { snapshot: true, requireSingleLink: true });
      if (original === null ? current !== null : current === null || !original.equals(current)) {
        throw new RangeError('catálogo alterado externamente; nenhuma alteração gravada');
      }
    }
    await rename(temp, filename);
  } catch (error) {
    if (created) await unlink(temp).catch(() => {});
    throw error;
  }
  return entries.length;
}

// Keep the entire CLI read-modify-write under one filesystem lock.
export async function updateCatalog(change, filename = defaultCatalogPath()) {
  requireUnambiguousWritePath(filename);
  const file = resolve(filename);
  const lock = file + '.lock';
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error('catálogo em uso; aguarde e execute o comando novamente', { cause: error });
    }
    throw error;
  }

  try {
    // Do not rewrite foreign metadata that is ignored by read-only reports.
    const { purchases, bytes } = await readCatalog(file, { rejectUnknownFields: true, requireSingleLink: true, snapshot: true });
    await writeCatalog(await change(purchases), file, bytes);
  } finally {
    await rmdir(lock);
  }
}

// Copy the exact validated bytes, including receipt attachments, without altering
// the original or replacing a destination. Atomic replacement by a concurrent
// CLI writer leaves the opened snapshot readable.
export async function backupCatalog(destination, filename = defaultCatalogPath()) {
  const { bytes } = await readCatalog(filename, { requireExisting: true, snapshot: true });
  const temporary = join(dirname(destination), '.backup-' + randomUUID() + '.tmp');
  let created = false;
  try {
    const file = await open(temporary, 'wx', 0o600);
    created = true;
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temporary, destination);
  } finally {
    if (created) await unlink(temporary);
  }
}
