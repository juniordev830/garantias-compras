import { constants } from 'node:fs';
import { lstat, open, link, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const MAX_RECEIPT_BYTES = 256 * 1024;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function validateReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
      Object.keys(receipt).length !== 2 || !Object.hasOwn(receipt, 'base64') ||
      !Object.hasOwn(receipt, 'sha256') || typeof receipt.base64 !== 'string' ||
      receipt.base64.length > Math.ceil(MAX_RECEIPT_BYTES / 3) * 4 ||
      typeof receipt.sha256 !== 'string') {
    throw new RangeError('comprovante inválido');
  }
  const bytes = Buffer.from(receipt.base64, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_RECEIPT_BYTES ||
      bytes.toString('base64') !== receipt.base64 || digest(bytes) !== receipt.sha256) {
    throw new RangeError('comprovante inválido');
  }
  return Object.freeze({ base64: receipt.base64, sha256: receipt.sha256 });
}

export async function readReceipt(filename) {
  try {
    const before = await lstat(filename);
    if (!before.isFile()) throw new Error();
    const file = await open(filename, constants.O_RDONLY |
      (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    try {
      const actual = await file.stat();
      if (!actual.isFile() || actual.dev !== before.dev || actual.ino !== before.ino) throw new Error();
      const buffer = Buffer.allocUnsafe(MAX_RECEIPT_BYTES + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, null);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (!size || size > MAX_RECEIPT_BYTES) throw new Error();
      const bytes = buffer.subarray(0, size);
      return { base64: bytes.toString('base64'), sha256: digest(bytes) };
    } finally {
      await file.close();
    }
  } catch {
    throw new Error('comprovante deve ser arquivo regular, não vazio, de até 256 KiB');
  }
}

export async function extractReceipt(receipt, filename) {
  const validated = validateReceipt(receipt);
  const temporary = join(dirname(filename), '.receipt-' + randomUUID() + '.tmp');
  // Publish only a complete file, without following or replacing a destination.
  let created = false;
  try {
    const file = await open(temporary, 'wx', 0o600);
    created = true;
    try {
      await file.writeFile(Buffer.from(validated.base64, 'base64'));
    } finally {
      await file.close();
    }
    await link(temporary, filename);
  } catch {
    throw new Error('não foi possível extrair; use destino inexistente em pasta local existente');
  } finally {
    if (created) await unlink(temporary).catch(() => {});
  }
}
