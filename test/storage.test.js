import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdtemp, rm, readFile, writeFile, link, unlink, readdir } from 'node:fs/promises';
import { loadCatalog, saveCatalog, updateCatalog } from '../src/storage.js';

const example = {
  id: 'monitor-1', product: 'Monitor', seller: 'Loja A',
  purchaseDate: '2026-11-01', warrantyDays: 365,
  priceCents: 129900, receiptNote: '',
};

async function withTempFile(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'gx-warranty-test-'));
  try {
    await fn(join(dir, 'private', 'catalog.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('new catalog loads as empty list', async () => {
  await withTempFile(async (file) => {
    assert.deepEqual(await loadCatalog(file), []);
  });
});

test('writes and reloads a versioned catalog', async () => {
  await withTempFile(async (file) => {
    assert.equal(await saveCatalog([example], file), 1);
    const data = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.purchases[0].id, example.id);
    assert.deepEqual((await loadCatalog(file)).map(item => item.id), [example.id]);
    await saveCatalog([], file);
    assert.deepEqual(await loadCatalog(file), []);
  });
});

test('does not overwrite valid data when proposed entries are invalid', async () => {
  await withTempFile(async (file) => {
    await saveCatalog([example], file);
    const before = await readFile(file, 'utf8');
    await assert.rejects(saveCatalog([{ ...example, priceCents: -3 }], file), RangeError);
    assert.equal(await readFile(file, 'utf8'), before);
  });
});

test('rejects malformed or unsupported JSON', async () => {
  await withTempFile(async (file) => {
    await saveCatalog([], file);
    await writeFile(file, '{invalid json}', 'utf8');
    await assert.rejects(loadCatalog(file), SyntaxError);
    await writeFile(file, '{"schemaVersion":2,"purchases":[]}', 'utf8');
    await assert.rejects(loadCatalog(file), RangeError);
    await writeFile(file, '{"schemaVersion":1,"purchases":"bad"}', 'utf8');
    await assert.rejects(loadCatalog(file), RangeError);
  });
});

test('checks the raw byte limit before decoding a catalog', async () => {
  await withTempFile(async (file) => {
    await saveCatalog([], file);
    const empty = await readFile(file);
    const atLimit = Buffer.concat([empty, Buffer.alloc(1_000_000 - empty.length, 32)]);
    await writeFile(file, atLimit);
    assert.deepEqual(await loadCatalog(file), []);
    await writeFile(file, Buffer.concat([atLimit, Buffer.from([0xff])]));
    await assert.rejects(loadCatalog(file), /muito grande/);
  });
});

test('library refuses to overwrite a catalog with another hard-link name', { skip: process.platform === 'win32' }, async () => {
  await withTempFile(async (file) => {
    await saveCatalog([example], file);
    const before = await readFile(file);
    const alias = file + '.alias';
    await link(file, alias);
    await assert.rejects(saveCatalog([], file), /links físicos/);
    assert.deepEqual(await readFile(file), before);
    assert.deepEqual(await readFile(alias), before);
    await unlink(alias);
    assert.equal(await saveCatalog([], file), 0);
  });
});

test('catalog mutation aborts if a hard link appears during the change callback', { skip: process.platform === 'win32' }, async () => {
  await withTempFile(async (file) => {
    await saveCatalog([example], file);
    const before = await readFile(file);
    const alias = file + '.alias';
    await assert.rejects(updateCatalog(async () => {
      await link(file, alias);
      return [];
    }, file), /links físicos/);
    assert.deepEqual(await readFile(file), before);
    assert.deepEqual(await readFile(alias), before);
    await unlink(alias);
    await updateCatalog(() => [], file);
    assert.deepEqual(await loadCatalog(file), []);
  });
});

for (const scenario of ['alterado', 'removido', 'criado']) {
  test(`update rejects external catalog change (${scenario}) before replacement`, async () => {
    await withTempFile(async (file) => {
      if (scenario !== 'criado') await saveCatalog([example], file);
      const external = Buffer.from(JSON.stringify({schemaVersion: 1, purchases: [
        {...example, product: 'Produto fictício externo'}
      ]}) + '\n');
      await assert.rejects(updateCatalog(async (entries) => {
        if (scenario === 'removido') await unlink(file);
        else await writeFile(file, external);
        return [...entries, {...example, id: 'second'}];
      }, file), /catálogo alterado externamente/);
      if (scenario === 'removido') await assert.rejects(readFile(file), {code: 'ENOENT'});
      else assert.deepEqual(await readFile(file), external);
      assert.deepEqual(await readdir(dirname(file)), scenario === 'removido' ? [] : ['catalog.json']);
      await updateCatalog(entries => entries, file);
    });
  });
}

// Inject an external, same-length write after a confirmed descriptor read.
// This is deterministic and does not depend on scheduling a live racing process.
test('readers refuse detected in-place changes while reading catalog or receipt', async () => {
  await withTempFile(async (file) => {
    await saveCatalog([example], file);
    const original = await readFile(file);
    const external = Buffer.from(original.toString('utf8').replace('Monitor', 'Produto'));
    assert.equal(original.length, external.length);
    const backup = file + '.backup';
    const { open, utimes } = await import('node:fs/promises');
    const { backupCatalog, validateStoredCatalog } = await import('../src/storage.js');
    const { readReceipt } = await import('../src/receipt.js');
    const probe = await open(file, 'r');
    const prototype = Object.getPrototypeOf(probe);
    const read = prototype.read;
    await probe.close();
    let changed;
    try {
      for (const operation of [
        () => loadCatalog(file),
        () => validateStoredCatalog(file),
        () => backupCatalog(backup, file),
        () => updateCatalog(entries => entries, file),
        () => readReceipt(file),
      ]) {
        await writeFile(file, original);
        changed = false;
        prototype.read = async function (...args) {
          const result = await read.apply(this, args);
          if (!changed && result.bytesRead > 0) {
            changed = true;
            await writeFile(file, external);
            // Guarantee a distinct mtime even on coarse timestamp filesystems.
            await utimes(file, new Date('2000-01-01Z'), new Date('2000-01-01Z'));
          }
          return result;
        };
        try {
          await assert.rejects(operation, /alterad|comprovante deve ser/);
          assert.equal(changed, true);
          assert.deepEqual(await readFile(file), external);
          assert.deepEqual(await readdir(dirname(file)), ['catalog.json']);
        } finally {
          prototype.read = read;
        }
      }
    } finally {
      prototype.read = read;
    }
  });
});
