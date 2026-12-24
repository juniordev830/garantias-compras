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
