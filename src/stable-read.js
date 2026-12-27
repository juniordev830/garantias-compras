// Read a bounded, already opened regular file without accepting a detected
// in-place modification. An atomic replacement may also invalidate the
// descriptor metadata; callers can retry instead of publishing stale bytes.
export async function readStableBytes(file, opened, maxBytes) {
  const buffer = Buffer.allocUnsafe(maxBytes + 1);
  let size = 0;
  while (size < buffer.length) {
    const { bytesRead } = await file.read(buffer, size, buffer.length - size, null);
    if (!bytesRead) break;
    size += bytesRead;
  }
  const after = await file.stat({ bigint: true });
  const fields = ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs'];
  if (fields.some(field => opened[field] !== after[field]) ||
      (size <= maxBytes && BigInt(size) !== opened.size)) {
    throw new RangeError('arquivo alterado durante a leitura; tente novamente');
  }
  return buffer.subarray(0, size);
}
