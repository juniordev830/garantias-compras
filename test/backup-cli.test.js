import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, symlinkSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function cli(file, ...args) {
  return spawnSync(process.execPath, ['src/cli.js', ...args], {
    env: { ...process.env, GX_WARRANTY_CATALOG: file }, encoding: 'utf8', timeout: 10000,
  });
}
test('backup preserves exact catalog and receipt, never overwrites and supports recovery', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gx-backup-'));
  try {
    const file = join(dir, 'catalog.json'), backup = join(dir, 'backup.json');
    const receipt = join(dir, 'receipt.bin'), recovered = join(dir, 'recovered.bin');
    writeFileSync(receipt, Buffer.from([0, 255, 42]));
    assert.equal(cli(file, 'add', 'fiction', 'Produto', 'Loja', '2026-12-01', '30', '100').status, 0);
    assert.equal(cli(file, 'attach', 'fiction', receipt).status, 0);
    const before = readFileSync(file);
    const result = cli(file, 'backup', backup);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(backup), before);
    if (process.platform !== 'win32') assert.equal(statSync(backup).mode & 0o777, 0o600);
    assert.notEqual(cli(file, 'backup', backup).status, 0);
    assert.notEqual(cli(file, 'backup', file).status, 0);
    assert.deepEqual(readFileSync(file), before);
    assert.equal(cli(file, 'remove', 'fiction').status, 0);
    assert.equal(cli(backup, 'validate').status, 0);
    assert.equal(cli(backup, 'extract-receipt', 'fiction', recovered).status, 0);
    assert.deepEqual(readFileSync(recovered), readFileSync(receipt));
    const bad = join(dir, 'bad.json'), missing = join(dir, 'missing.json'), target = join(dir, 'target.json');
    writeFileSync(bad, '{bad');
    assert.notEqual(cli(bad, 'backup', target).status, 0);
    assert.notEqual(cli(missing, 'backup', target).status, 0);
    assert.equal(existsSync(target), false);
    assert.ok(!readdirSync(dir).some(name => name.endsWith('.tmp')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('refuses symlink catalog and backup destination without exposing paths', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'gx-link-'));
  try {
    const file = join(dir, 'private-path.json'), link = join(dir, 'link.json'), out = join(dir, 'out.json');
    assert.equal(cli(file, 'add', 'fiction', 'Produto', 'Loja', '2026-12-01', '30', '100').status, 0);
    const bytes = readFileSync(file);
    symlinkSync(file, link);
    assert.notEqual(cli(link, 'backup', out).status, 0);
    assert.notEqual(cli(link, 'validate').status, 0);
    assert.notEqual(cli(link, 'add', 'second', 'Produto', 'Loja', '2026-12-01', '30', '100').status, 0);
    const rejected = cli(file, 'backup', link);
    assert.notEqual(rejected.status, 0);
    assert.doesNotMatch(rejected.stderr, /private-path|link\.json/);
    assert.deepEqual(readFileSync(file), bytes);
    assert.equal(existsSync(out), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('removal preview preserves receipt and catalog, never creates a lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gx-preview-'));
  try {
    const file = join(dir, 'catalog.json'), receipt = join(dir, 'receipt.bin');
    writeFileSync(receipt, Buffer.from([0, 255, 42]));
    assert.equal(cli(file, 'add', 'fiction', 'PRIVATEPRODUCT', 'PRIVATESELLER', '2026-12-01', '30', '100').status, 0);
    assert.equal(cli(file, 'attach', 'fiction', receipt).status, 0);
    const before = readFileSync(file), entries = readdirSync(dir), mtime = statSync(file).mtimeMs;
    const preview = cli(file, 'remove', 'fiction', '--simular');
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(preview.stdout, 'Simulação: 1 compra seria removida (com comprovante); catálogo não alterado.\n');
    for (const args of [['remove', 'absent', '--simular'], ['remove', 'fiction', '--invalid'], ['remove', 'fiction', '--simular', '--simular']]) {
      const denied = cli(file, ...args);
      assert.notEqual(denied.status, 0);
      assert.equal(denied.stdout, '');
    }
    assert.deepEqual(readFileSync(file), before);
    assert.deepEqual(readdirSync(dir), entries);
    assert.equal(statSync(file).mtimeMs, mtime);
    const document = JSON.parse(before);
    document.future = 'opaque';
    writeFileSync(file, JSON.stringify(document));
    const extended = readFileSync(file);
    assert.notEqual(cli(file, 'remove', 'fiction', '--simular').status, 0);
    assert.deepEqual(readFileSync(file), extended);
    assert.deepEqual(readdirSync(dir), entries);
    writeFileSync(file, before);
    assert.equal(cli(file, 'remove', 'fiction').status, 0);
    assert.deepEqual(JSON.parse(readFileSync(file)).purchases, []);
    assert.equal(cli(file, 'add', 'simple', 'Produto', 'Loja', '2026-12-01', '30', '100').status, 0);
    const withoutReceipt = readFileSync(file);
    assert.equal(cli(file, 'remove', 'simple', '--simular').stdout,
      'Simulação: 1 compra seria removida; catálogo não alterado.\n');
    assert.deepEqual(readFileSync(file), withoutReceipt);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('removal preview rejects an oversized resulting canonical catalog', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gx-preview-size-'));
  try {
    const file = join(dir, 'catalog.json');
    const purchases = Array.from({length: 2600}, (_, i) => ({
      id: 'item' + i, product: 'Produto', seller: 'Loja', purchaseDate: '2026-12-01',
      warrantyDays: 30, priceCents: 100, receiptNote: 'x'.repeat(200),
    }));
    const raw = JSON.stringify({schemaVersion: 1, purchases});
    assert.ok(Buffer.byteLength(raw) < 1_000_000);
    assert.ok(Buffer.byteLength(JSON.stringify({schemaVersion: 1, purchases: purchases.slice(1)}, null, 2)) > 1_000_000);
    writeFileSync(file, raw);
    assert.equal(cli(file, 'validate').status, 0);
    const rejected = cli(file, 'remove', 'item0', '--simular');
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /1 MB/);
    assert.equal(rejected.stdout, '');
    assert.equal(readFileSync(file, 'utf8'), raw);
    assert.deepEqual(readdirSync(dir), ['catalog.json']);
    assert.notEqual(cli(file, 'remove', 'item0').status, 0);
    assert.equal(readFileSync(file, 'utf8'), raw);
    assert.deepEqual(readdirSync(dir), ['catalog.json']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
