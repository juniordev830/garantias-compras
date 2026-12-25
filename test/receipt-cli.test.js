import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, symlink, stat, link, readdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('attaches and recovers receipt bytes privately, preserves catalog and refuses unsafe files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-receipt-'));
  try {
    const catalog = join(dir, 'catalog.json');
    const source = join(dir, 'source.bin');
    const destination = join(dir, 'restored.bin');
    const secret = Buffer.from('fictitious-receipt-secret\0é');
    await writeFile(source, secret);
    const cli = (...args) => spawnSync(process.execPath, ['src/cli.js', ...args], {
      encoding: 'utf8', env: { ...process.env, GX_WARRANTY_CATALOG: catalog }, timeout: 5000,
    });
    const ok = (...args) => {
      const result = cli(...args);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    const fail = (...args) => {
      const result = cli(...args);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.ok(!result.stderr.includes(dir));
    };

    ok('add', 'a', 'Fictício', 'Loja', '2026-01-01', '365', '10000');
    const original = await readFile(catalog);
    fail('attach', 'missing', source);
    await writeFile(join(dir, 'large'), Buffer.alloc(262145));
    fail('attach', 'a', join(dir, 'large'));
    fail('attach', 'a', dir);
    if (process.platform !== 'win32') {
      await symlink(source, join(dir, 'link'));
      fail('attach', 'a', join(dir, 'link'));
    }
    assert.deepEqual(await readFile(catalog), original);

    ok('attach', 'a', source);
    const stored = await readFile(catalog);
    assert.notDeepEqual(stored, original);
    assert.deepEqual(await readFile(source), secret);
    for (const args of [['list'], ['show', 'a', '--json'], ['summary', '--json'], ['export-csv'], ['validate']]) {
      const output = ok(...args);
      assert.ok(!output.includes('fictitious-receipt-secret') && !output.includes(secret.toString('base64')));
    }
    fail('attach', 'a', source);
    fail('extract-receipt', 'a', source);
    assert.deepEqual(await readFile(catalog), stored);
    assert.deepEqual(await readFile(source), secret);

    ok('edit', 'a', 'product', 'Editado');
    ok('extract-receipt', 'a', destination);
    assert.deepEqual(await readFile(destination), secret);
    if (process.platform !== 'win32') assert.equal((await stat(destination)).mode & 0o777, 0o600);
    fail('extract-receipt', 'a', destination);
    ok('detach', 'a');
    fail('extract-receipt', 'a', join(dir, 'absent'));
    assert.deepEqual(await readFile(source), secret);
    assert.deepEqual(await readFile(destination), secret);
    ok('validate');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('attachment limit, integrity, exclusive destination and catalog size are enforced', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-receipt-bounds-'));
  try {
    const catalog = join(dir, 'catalog.json');
    const source = join(dir, 'exact.bin');
    await writeFile(source, Buffer.alloc(262144, 0xff));
    const cli = (...args) => spawnSync(process.execPath, ['src/cli.js', ...args], {
      encoding: 'utf8', env: { ...process.env, GX_WARRANTY_CATALOG: catalog }, timeout: 5000,
    });
    const expectStatus = (expected, ...args) => {
      const result = cli(...args);
      assert.equal(result.status, expected, result.stderr);
      if (expected) assert.equal(result.stdout, '');
      return result;
    };
    for (const id of ['a', 'b', 'c']) expectStatus(0, 'add', id, 'Produto', 'Loja', '2026-01-01', '365', '100');
    expectStatus(0, 'attach', 'a', source);
    expectStatus(0, 'attach', 'b', source);
    const snapshot = await readFile(catalog);
    expectStatus(1, 'attach', 'c', source); // three full receipts exceed the 1 MB catalog limit
    assert.deepEqual(await readFile(catalog), snapshot);
    if (process.platform !== 'win32') {
      const missing = join(dir, 'missing');
      const linkPath = join(dir, 'destination-link');
      await symlink(missing, linkPath);
      expectStatus(1, 'extract-receipt', 'a', linkPath);
      await assert.rejects(stat(missing), { code: 'ENOENT' });
    }
    const output = join(dir, 'recovered');
    expectStatus(0, 'extract-receipt', 'a', output);
    assert.deepEqual(await readFile(output), await readFile(source));
    const invalid = JSON.parse(snapshot);
    invalid.purchases[0].receiptAttachment.sha256 = '0'.repeat(64);
    await writeFile(catalog, JSON.stringify(invalid));
    const corrupt = await readFile(catalog);
    expectStatus(1, 'validate');
    expectStatus(1, 'extract-receipt', 'a', join(dir, 'invalid'));
    expectStatus(1, 'edit', 'b', 'product', 'should not write');
    assert.deepEqual(await readFile(catalog), corrupt);
    await writeFile(catalog, snapshot);
    expectStatus(0, 'validate');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('hard-linked catalogs never diverge or retain a detached receipt under another name', { skip: process.platform === 'win32' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gx-hardlink-'));
  try {
    const catalog = join(dir, 'catalog.json');
    const alias = join(dir, 'alias.json');
    const receipt = join(dir, 'receipt.bin');
    await writeFile(receipt, Buffer.from('synthetic private receipt'));
    const cli = (file, ...args) => spawnSync(process.execPath, ['src/cli.js', ...args], {
      encoding: 'utf8', env: { ...process.env, GX_WARRANTY_CATALOG: file }, timeout: 5000,
    });
    assert.equal(cli(catalog, 'add', 'a', 'Produto', 'Loja', '2026-01-01', '365', '100').status, 0);
    assert.equal(cli(catalog, 'attach', 'a', receipt).status, 0);
    const original = await readFile(catalog);
    await link(catalog, alias);
    for (const [file, args] of [
      [alias, ['detach', 'a']],
      [catalog, ['edit', 'a', 'product', 'Modificado']],
      [alias, ['remove', 'a']],
      [catalog, ['add', 'b', 'Outro', 'Loja', '2026-01-01', '365', '100']],
    ]) {
      const result = cli(file, ...args);
      assert.equal(result.status, 1, result.stdout);
      assert.equal(result.stdout, '');
      assert.ok(!result.stderr.includes(dir));
      assert.deepEqual(await readFile(catalog), original);
      assert.deepEqual(await readFile(alias), original);
      assert.equal((await stat(catalog)).ino, (await stat(alias)).ino);
      assert.ok(!(await readdir(dir)).some(name => name.endsWith('.tmp') || name.endsWith('.lock')));
    }
    const validation = cli(alias, 'validate');
    assert.equal(validation.status, 1);
    assert.match(validation.stderr, /links físicos/);
    assert.equal(cli(alias, 'list').status, 0);
    // Read-only recovery remains possible, and an independent backup is not an alias.
    const backup = join(dir, 'backup.json');
    assert.equal(cli(alias, 'backup', backup).status, 0);
    assert.deepEqual(await readFile(backup), original);
    assert.notEqual((await stat(backup)).ino, (await stat(catalog)).ino);
    await unlink(alias);
    assert.equal(cli(catalog, 'detach', 'a').status, 0);
    assert.ok(!JSON.parse(await readFile(catalog, 'utf8')).purchases[0].receiptAttachment);
    assert.deepEqual(await readFile(backup), original);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
