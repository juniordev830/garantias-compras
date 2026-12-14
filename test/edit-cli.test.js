import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const executable = join(root, 'src', 'cli.js');

function cli(filename, ...args) {
  return spawnSync(process.execPath, [executable, ...args], {
    cwd: root,
    env: { ...process.env, GX_WARRANTY_CATALOG: filename },
    encoding: 'utf8',
    timeout: 10_000,
  });
}

test('edit atualiza campos suportados e o CSV reflete o catálogo', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-edit-'));
  const filename = join(directory, 'catalog.json');
  try {
    const created = cli(filename, 'add', 'monitor-1', 'Monitor', 'Loja A',
      '2026-10-01', '365', '199900', 'Comprovante privado');
    assert.equal(created.status, 0, created.stderr);

    for (const [field, value] of [
      ['product', 'Monitor 27 polegadas'],
      ['seller', 'Loja B'],
      ['purchaseDate', '2026-10-02'],
      ['warrantyDays', '180'],
      ['priceCents', '150000'],
      ['receiptNote', 'Nota guardada localmente'],
    ]) {
      const result = cli(filename, 'edit', 'monitor-1', field, value);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Compra atualizada/);
    }

    const catalog = JSON.parse(readFileSync(filename, 'utf8'));
    assert.equal(catalog.schemaVersion, 1);
    assert.deepEqual(catalog.purchases, [{
      id: 'monitor-1',
      product: 'Monitor 27 polegadas',
      seller: 'Loja B',
      purchaseDate: '2026-10-02',
      warrantyDays: 180,
      priceCents: 150000,
      receiptNote: 'Nota guardada localmente',
    }]);

    const exported = cli(filename, 'export-csv');
    assert.equal(exported.status, 0, exported.stderr);
    assert.match(exported.stdout, /Monitor 27 polegadas/);
    assert.match(exported.stdout, /150000/);
    assert.doesNotMatch(exported.stdout, /Nota guardada localmente/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('edit inválido preserva exatamente os dados persistidos', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-edit-'));
  const filename = join(directory, 'catalog.json');
  try {
    assert.equal(cli(filename, 'add', 'bike-1', 'Bicicleta', 'Loja X',
      '2026-11-01', '90', '110000').status, 0);
    const before = readFileSync(filename, 'utf8');
    const invalid = [
      ['edit', 'bike-1', 'id', 'novo-id'],
      ['edit', 'bike-1', 'product', '   '],
      ['edit', 'bike-1', 'purchaseDate', '2026-02-30'],
      ['edit', 'bike-1', 'warrantyDays', '-1'],
      ['edit', 'bike-1', 'warrantyDays', '3651'],
      ['edit', 'bike-1', 'priceCents', '1.25'],
      ['edit', 'bike-1', 'priceCents', '999999999999999999'],
      ['edit', 'nao-existe', 'seller', 'Loja'],
      ['edit', 'bike-1', 'seller'],
      ['edit', 'bike-1', 'seller', 'Loja', 'extra'],
    ];
    for (const args of invalid) {
      const result = cli(filename, ...args);
      assert.notEqual(result.status, 0, args.join(' '));
      assert.equal(readFileSync(filename, 'utf8'), before, args.join(' '));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('add e edit bloqueiam vencimentos além de quatro dígitos sem alterar o catálogo', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-limit-'));
  const filename = join(directory, 'catalog.json');
  try {
    const valid = cli(filename, 'add', 'limite', 'Monitor', 'Loja', '9999-12-30', '1', '100');
    assert.equal(valid.status, 0, valid.stderr);
    const before = readFileSync(filename, 'utf8');
    for (const args of [
      ['add', 'fora', 'Monitor', 'Loja', '9999-12-31', '1', '100'],
      ['edit', 'limite', 'warrantyDays', '2'],
      ['edit', 'limite', 'purchaseDate', '9999-12-31'],
    ]) {
      const invalid = cli(filename, ...args);
      assert.notEqual(invalid.status, 0);
      assert.match(invalid.stderr, /vencimento.*9999-12-31/);
      assert.equal(readFileSync(filename, 'utf8'), before);
    }
    const exported = cli(filename, 'export-csv');
    assert.equal(exported.status, 0, exported.stderr);
    assert.match(exported.stdout, /9999-12-31/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('registro legado fora do intervalo continua acessível e pode ser corrigido', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-legacy-'));
  const filename = join(directory, 'catalog.json');
  try {
    writeFileSync(filename, JSON.stringify({ schemaVersion: 1, purchases: [{
      id: 'legado', product: 'Monitor', seller: 'Loja',
      purchaseDate: '9999-12-31', warrantyDays: 1, priceCents: 100,
    }] }));
    const listed = cli(filename, 'export-csv');
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /legado/);
    const changed = cli(filename, 'edit', 'legado', 'warrantyDays', '0');
    assert.equal(changed.status, 0, changed.stderr);
    const exported = cli(filename, 'export-csv');
    assert.equal(exported.status, 0, exported.stderr);
    assert.match(exported.stdout, /9999-12-31/);
    assert.doesNotMatch(exported.stdout, /010000/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('edit grava vários campos juntos sem validar estados intermediários', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-edit-pairs-'));
  const filename = join(directory, 'catalog.json');
  try {
    const added = cli(filename, 'add', 'limite', 'Monitor fictício', 'Loja fictícia',
      '9999-12-30', '1', '100');
    assert.equal(added.status, 0, added.stderr);
    const other = cli(filename, 'add', 'outro', 'Teclado fictício', 'Loja fictícia',
      '2026-12-01', '30', '150');
    assert.equal(other.status, 0, other.stderr);
    const before = JSON.parse(readFileSync(filename, 'utf8'));
    const changed = cli(filename, 'edit', 'limite',
      'purchaseDate', '9999-12-31', 'warrantyDays', '0', 'priceCents', '125');
    assert.equal(changed.status, 0, changed.stderr);
    assert.match(changed.stdout, /Compra atualizada: limite/);
    const after = JSON.parse(readFileSync(filename, 'utf8'));
    assert.deepEqual(after.purchases, [{
      ...before.purchases[0], purchaseDate: '9999-12-31', warrantyDays: 0, priceCents: 125,
    }, before.purchases[1]]);
    const view = cli(filename, 'list', 'all', 'limite', '--as-of', '9999-12-31');
    assert.equal(view.status, 0, view.stderr);
    assert.match(view.stdout, /vencimento=9999-12-31/);
    assert.match(view.stdout, /R\$=1\.25/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('qualquer par inválido na edição múltipla preserva o catálogo', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-edit-pairs-'));
  const filename = join(directory, 'catalog.json');
  try {
    const added = cli(filename, 'add', 'item', 'Produto fictício', 'Loja fictícia',
      '9999-12-30', '1', '100');
    assert.equal(added.status, 0, added.stderr);
    const before = readFileSync(filename);
    for (const [fields, expected] of [
      [['seller', 'Outra loja', 'priceCents'], /uso: edit/],
      [['seller', 'Outra loja', 'seller', 'Loja repetida'], /campo repetido/],
      [['seller', 'Outra loja', 'id', 'novo'], /campo inválido/],
      [['seller', 'Outra loja', 'priceCents', '-1'], /inteiro não negativo/],
      [['seller', 'Outra loja', 'purchaseDate', '9999-12-31'], /vencimento.*9999-12-31/],
    ]) {
      const rejected = cli(filename, 'edit', 'item', ...fields);
      assert.equal(rejected.status, 1);
      assert.equal(rejected.stdout, '');
      assert.match(rejected.stderr, expected);
      assert.deepEqual(readFileSync(filename), before);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('catálogo com UTF-8 inválido não é interpretado nem regravado pela CLI', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-encoding-'));
  const filename = join(directory, 'catalog.json');
  try {
    const created = cli(filename, 'add', 'ficticio-1', 'Câmera de teste \uFFFD',
      'Loja fictícia', '2026-10-01', '365', '0');
    assert.equal(created.status, 0, created.stderr);
    const valid = readFileSync(filename);
    const listed = cli(filename, 'list');
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, /Câmera de teste \uFFFD/);

    const replacement = Buffer.from('\uFFFD');
    const offset = valid.indexOf(replacement);
    assert.ok(offset >= 0);
    const invalid = Buffer.concat([
      valid.subarray(0, offset), Buffer.from([0xC3, 0x28]), valid.subarray(offset + replacement.length),
    ]);
    writeFileSync(filename, invalid);

    for (const args of [['list'], ['edit', 'ficticio-1', 'seller', 'Outra loja fictícia']]) {
      const rejected = cli(filename, ...args);
      assert.equal(rejected.status, 1, rejected.stdout);
      assert.equal(rejected.stdout, '');
      assert.match(rejected.stderr, /UTF-8 inválido/);
      assert.deepEqual(readFileSync(filename), invalid);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('show, edit e remove tratam espaços no ID sem ignorar maiúsculas', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gx-warranty-id-'));
  const filename = join(directory, 'catalog.json');
  try {
    for (const id of ['Monitor-1', 'monitor-1']) {
      const result = cli(filename, 'add', id, 'Tela fictícia', 'Loja A', '2026-10-01', '90', '1000');
      assert.equal(result.status, 0, result.stderr);
    }
    const before = readFileSync(filename, 'utf8');
    const show = cli(filename, 'show', ' Monitor-1 ');
    assert.equal(show.status, 0, show.stderr);
    assert.equal(readFileSync(filename, 'utf8'), before);

    const edit = cli(filename, 'edit', ' Monitor-1 ', 'priceCents', '1250');
    assert.equal(edit.status, 0, edit.stderr);
    assert.match(edit.stdout, /Compra atualizada: Monitor-1 /);
    const after = JSON.parse(readFileSync(filename, 'utf8')).purchases;
    assert.deepEqual(after.map(({ id, priceCents }) => [id, priceCents]), [
      ['Monitor-1', 1250], ['monitor-1', 1000],
    ]);

    const remove = cli(filename, 'remove', ' Monitor-1 ');
    assert.equal(remove.status, 0, remove.stderr);
    assert.match(remove.stdout, /Compra removida: Monitor-1\n/);
    assert.deepEqual(JSON.parse(readFileSync(filename, 'utf8')).purchases, [after[1]]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
