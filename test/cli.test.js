import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const cliPath = join(root, 'src', 'cli.js');

function runCli(file, args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    env: { ...process.env, GX_WARRANTY_CATALOG: file },
    encoding: 'utf8',
    timeout: 10_000,
  });
}

test('CLI supports help, adding, listing, summary and deleting', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-cli-'));
  const file = join(folder, 'storage.json');
  try {
    assert.equal(runCli(file, ['help']).status, 0);
    const add = runCli(file, [
      'add', 'item-1', 'Teclado', 'Loja A',
      '2026-11-02', '180', '15990', 'Recibo guardado',
    ]);
    assert.equal(add.status, 0, add.stderr);
    assert.match(add.stdout, /Compra cadastrada/);
    const list = runCli(file, ['list']);
    assert.equal(list.status, 0);
    assert.match(list.stdout, /Teclado/);
    const summary = runCli(file, ['summary']);
    assert.equal(summary.status, 0);
    assert.match(summary.stdout, /Investimento: R\$ 159\.90/);
    const duplicate = runCli(file, [
      'add', 'item-1', 'Teclado', 'Loja A', '2026-11-02', '180', '15990',
    ]);
    assert.notEqual(duplicate.status, 0);
    assert.match(duplicate.stderr, /cadastrada/);
    const removed = runCli(file, ['remove', 'item-1']);
    assert.equal(removed.status, 0);
    assert.match(runCli(file, ['list']).stdout, /Nenhuma compra/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI rejects invalid arguments without writing a catalog', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-cli-'));
  const file = join(folder, 'storage.json');
  try {
    const invalid = runCli(file, [
      'add', 'id', 'Produto', 'Loja', '2026-02-30', '40', '10000',
    ]);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /data de calendário/);
    assert.notEqual(runCli(file, ['expiring', 'not-a-number']).status, 0);
    assert.notEqual(runCli(file, ['not-a-command']).status, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI runs when the project path contains spaces and a hash', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-cli-'));
  try {
    const project = join(folder, 'compras #1');
    mkdirSync(project);
    cpSync(join(root, 'package.json'), join(project, 'package.json'));
    cpSync(join(root, 'src'), join(project, 'src'), { recursive: true });
    const result = spawnSync(process.execPath, [join('src', 'cli.js'), 'help'], {
      cwd: project,
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Garantias e Compras/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});


test('CLI uses a shared reference date for listing, summaries and CSV', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-reference-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, product, days] of [['one', 'Teclado', '30'], ['two', 'Tela', '90']]) {
      const added = runCli(file, ['add', id, product, 'Loja', '2026-11-01', days, '1200', 'Nota reservada']);
      assert.equal(added.status, 0, added.stderr);
    }
    const before = readFileSync(file);
    const ref = ['--as-of', '2026-11-25'];
    const list = runCli(file, ['list', 'expiring', 'teclado', ...ref]);
    const expiring = runCli(file, ['expiring', ...ref, '7']);
    const summary = runCli(file, ['summary', ...ref]);
    const csv = runCli(file, ['export-csv', ...ref, 'expiring', 'teclado']);
    for (const result of [list, expiring, summary, csv]) assert.equal(result.status, 0, result.stderr);
    assert.match(list.stdout, /Teclado/);
    assert.match(expiring.stdout, /Teclado/);
    assert.doesNotMatch(expiring.stdout, /Tela/);
    assert.match(summary.stdout, /Vencendo: 1/);
    assert.match(csv.stdout, /^\uFEFF/);
    assert.match(csv.stdout, /Teclado/);
    assert.doesNotMatch(csv.stdout, /Tela|Nota reservada/);
    assert.equal(csv.stdout.split('\r\n').filter(Boolean).length, 2);
    assert.match(runCli(file, ['list', 'expired', 'teclado', '--as-of', '2026-12-03']).stdout, /Teclado/);
    for (const invalid of [['list', '--as-of', '2026-02-30'], ['summary', '--as-of'],
      ['export-csv', ...ref, ...ref]]) {
      const result = runCli(file, invalid);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI groups upcoming warranty expirations by UTC day only when requested', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-daily-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, days] of [['a', '2'], ['b', '0'], ['c', '2'], ['d', '3']]) {
      const added = runCli(file, ['add', id, 'Produto ' + id, 'Loja', '2026-12-03', days, '100']);
      assert.equal(added.status, 0, added.stderr);
    }
    const before = readFileSync(file);
    const ref = ['--as-of', '2026-12-03'];
    const detailed = runCli(file, ['expiring', '2', ...ref]);
    assert.equal(detailed.status, 0, detailed.stderr);
    assert.match(detailed.stdout, /Produto b/);
    assert.doesNotMatch(detailed.stdout, /Produto d/);
    const grouped = runCli(file, ['expiring', '--by-day', ...ref, '2']);
    assert.equal(grouped.status, 0, grouped.stderr);
    assert.deepEqual(grouped.stdout.trim().split('\n'), [
      '2026-12-03 | 1 garantia',
      '2026-12-05 | 2 garantias',
    ]);
    const json = runCli(file, ['expiring', '2', ...ref, '--by-day-json']);
    assert.equal(json.status, 0, json.stderr);
    assert.equal(json.stderr, '');
    assert.deepEqual(JSON.parse(json.stdout), [
      { vencimento: '2026-12-03', quantidade: 1 },
      { vencimento: '2026-12-05', quantidade: 2 },
    ]);
    const emptyJson = runCli(file, ['expiring', '--by-day-json', '--as-of', '2026-12-07']);
    assert.equal(emptyJson.status, 0, emptyJson.stderr);
    assert.deepEqual(JSON.parse(emptyJson.stdout), []);
    for (const incompatible of ['--by-day', '--by-day-json']) {
      const bad = runCli(file, ['expiring', '--by-day-json', incompatible, ...ref]);
      assert.equal(bad.status, 1);
      assert.equal(bad.stdout, '');
      assert.match(bad.stderr, /--by-day/);
    }
    const zero = runCli(file, ['expiring', '0', ...ref, '--by-day']);
    assert.equal(zero.status, 0, zero.stderr);
    assert.equal(zero.stdout.trim(), '2026-12-03 | 1 garantia');
    const none = runCli(file, ['expiring', '--by-day', '--as-of', '2026-12-07']);
    assert.equal(none.status, 0, none.stderr);
    assert.equal(none.stdout.trim(), 'Nenhuma compra encontrada.');
    const repeated = runCli(file, ['expiring', '--by-day', '--by-day', ...ref]);
    assert.equal(repeated.status, 1);
    assert.equal(repeated.stdout, '');
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI distinguishes unknown query options from literal search text', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-query-options-'));
  const file = join(folder, 'storage.json');
  try {
    const add = runCli(file, ['add', 'mock-item', 'Produto --modelo', 'Loja Fictícia',
      '2026-01-01', '40', '100']);
    assert.equal(add.status, 0, add.stderr);
    const before = readFileSync(file);
    for (const args of [
      ['list', 'all', '--by-day'],
      ['export-csv', 'all', '--modelo'],
      ['summary', '--asoff'],
      ['expiring', '--outro'],
    ]) {
      const result = runCli(file, args);
      assert.equal(result.status, 1, args.join(' '));
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /opção de consulta desconhecida/);
    }
    for (const command of ['list', 'export-csv']) {
      const literal = runCli(file, [command, '--as-of', '2026-01-02', 'all', '--', '--modelo']);
      assert.equal(literal.status, 0, literal.stderr);
      assert.match(literal.stdout, /mock-item/);
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('detailed reports use a single line per purchase without rewriting the catalog or CSV', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-lines-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, product, seller] of [
      ['item-1', 'Teclado\r\nCompacto', 'Loja\nFictícia'],
      ['item-2', 'Mouse Óptico', 'Loja Exemplo'],
    ]) {
      const add = runCli(file, ['add', id, product, seller, '2026-11-01', '10', '15990']);
      assert.equal(add.status, 0, add.stderr);
    }
    const bytes = readFileSync(file);
    const when = ['--as-of', '2026-11-01'];
    const expected = [
      'item-1 | Teclado Compacto | Loja Fictícia | vencimento=2026-11-11 | dias=10 | status=expiring | R$=159.90',
      'item-2 | Mouse Óptico | Loja Exemplo | vencimento=2026-11-11 | dias=10 | status=expiring | R$=159.90',
      '',
    ].join('\n');
    for (const args of [['list'], ['expiring']]) {
      const out = runCli(file, [...args, ...when]);
      assert.equal(out.status, 0, out.stderr);
      assert.equal(out.stdout, expected);
    }
    const csv = runCli(file, ['export-csv', ...when]);
    assert.equal(csv.status, 0, csv.stderr);
    assert.match(csv.stdout, /"item-1","Teclado  Compacto","Loja Fictícia"/);
    assert.deepEqual(readFileSync(file), bytes);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('list and CSV find canonically equivalent accented text without rewriting the catalog', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-unicode-search-'));
  const file = join(folder, 'storage.json');
  try {
    const product = 'Câmera';
    const seller = 'Ótica Fictícia';
    const add = runCli(file, [
      'add', 'item-1', product, seller.normalize('NFD'), '2026-11-01', '10', '15990',
    ]);
    assert.equal(add.status, 0, add.stderr);
    const before = readFileSync(file);
    for (const command of ['list', 'export-csv']) {
      for (const query of ['CÂMERA'.normalize('NFD'), 'ÓTICA']) {
        const result = runCli(file, [command, 'all', query, '--as-of', '2026-11-01']);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /item-1/, command + ': ' + query);
      }
      const unaccented = runCli(file, [command, 'all', 'Camera', '--as-of', '2026-11-01']);
      assert.equal(unaccented.status, 0, unaccented.stderr);
      assert.doesNotMatch(unaccented.stdout, /item-1/);
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI shares a custom expiration window between list and CSV', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-window-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, days] of [['hoje', '0'], ['limite', '45'], ['depois', '46']]) {
      const added = runCli(file, ['add', id, 'Produto', 'Loja', '2030-01-01', days, '100']);
      assert.equal(added.status, 0, added.stderr);
    }
    const before = readFileSync(file);
    const ref = ['--as-of', '2030-01-01'];
    const original = runCli(file, ['list', 'expiring', ...ref]);
    assert.equal(original.status, 0, original.stderr);
    assert.doesNotMatch(original.stdout, /limite/);
    for (const command of ['list', 'export-csv']) {
      const extended = runCli(file, [command, 'expiring', '--within-days', '45', ...ref]);
      assert.equal(extended.status, 0, extended.stderr);
      assert.match(extended.stdout, /hoje/);
      assert.match(extended.stdout, /limite/);
      assert.doesNotMatch(extended.stdout, /depois/);
      const zero = runCli(file, [command, 'expiring', ...ref, '--within-days', '0']);
      assert.equal(zero.status, 0, zero.stderr);
      assert.match(zero.stdout, /hoje/);
      assert.doesNotMatch(zero.stdout, /limite|depois/);
      for (const options of [['--within-days'], ['--within-days', '3651'],
        ['--within-days', '-1'], ['--within-days', '1', '--within-days', '2']]) {
        const invalid = runCli(file, [command, 'expiring', ...ref, ...options]);
        assert.equal(invalid.status, 1);
        assert.equal(invalid.stdout, '');
      }
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('summary reports counts and cents only for the same selection as list and CSV', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-summary-filter-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, seller, days, cents] of [
      ['today', 'Ótica Fictícia', '0', '101'],
      ['limit', 'Ótica Fictícia', '45', '202'],
      ['beyond', 'Ótica Fictícia', '46', '404'],
      ['other', 'Outra Loja', '10', '808'],
    ]) {
      const added = runCli(file, ['add', id, 'Produto ' + id, seller, '2030-01-01', days, cents]);
      assert.equal(added.status, 0, added.stderr);
    }
    const before = readFileSync(file);
    const ref = ['--as-of', '2030-01-01'];
    const original = runCli(file, ['summary', ...ref]);
    assert.equal(original.status, 0, original.stderr);
    assert.match(original.stdout, /Compras: 4\nAtivas: 4\nVencendo: 2/);
    assert.match(original.stdout, /Investimento: R\$ 15\.15/);
    const filters = ['expiring', 'ÓTICA'.normalize('NFD'), '--within-days', '45', ...ref];
    const result = runCli(file, ['summary', ...filters]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trimEnd(), [
      'Compras: 2', 'Ativas: 2', 'Vencendo: 2', 'Vencidas: 0',
      'Investimento: R$ 3.03', 'Próximo vencimento: 2030-01-01',
    ].join('\n'));
    const structured = runCli(file, ['summary', ...filters, '--json']);
    assert.equal(structured.status, 0, structured.stderr);
    assert.deepEqual(JSON.parse(structured.stdout), {
      total: 2, active: 2, expiring: 2, expired: 0,
      totalPriceCents: 303, nextExpiration: '2030-01-01',
    });
    const textWithoutPrice = runCli(file, ['summary', ...filters, '--sem-valor']);
    assert.equal(textWithoutPrice.status, 0, textWithoutPrice.stderr);
    assert.equal(textWithoutPrice.stdout, result.stdout.replace('Investimento: R$ 3.03\n', ''));
    const jsonWithoutPrice = runCli(file, ['summary', ...filters, '--json', '--sem-valor']);
    assert.equal(jsonWithoutPrice.status, 0, jsonWithoutPrice.stderr);
    assert.deepEqual(JSON.parse(jsonWithoutPrice.stdout), {
      total: 2, active: 2, expiring: 2, expired: 0, nextExpiration: '2030-01-01',
    });
    const countsOnly = runCli(file, ['summary', ...filters, '--somente-contagens']);
    assert.equal(countsOnly.status, 0, countsOnly.stderr);
    assert.equal(countsOnly.stdout, 'Compras: 2\nAtivas: 2\nVencendo: 2\nVencidas: 0\n');
    const countsJson = runCli(file, ['summary', ...filters, '--json', '--somente-contagens']);
    assert.equal(countsJson.status, 0, countsJson.stderr);
    assert.deepEqual(JSON.parse(countsJson.stdout), { total: 2, active: 2, expiring: 2, expired: 0 });
    const countsWithPriceFlag = runCli(file, ['summary', ...filters, '--json', '--sem-valor', '--somente-contagens']);
    assert.equal(countsWithPriceFlag.status, 0, countsWithPriceFlag.stderr);
    assert.equal(countsWithPriceFlag.stdout, countsJson.stdout);
    const emptyCounts = runCli(file, ['summary', 'expired', ...ref, '--json', '--somente-contagens']);
    assert.equal(emptyCounts.status, 0, emptyCounts.stderr);
    assert.deepEqual(JSON.parse(emptyCounts.stdout), { total: 0, active: 0, expiring: 0, expired: 0 });
    for (const extra of [['summary', '--somente-contagens', '--somente-contagens'],
      ['list', '--somente-contagens'], ['export-csv', '--somente-contagens']]) {
      const invalid = runCli(file, extra);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, '');
    }
    for (const extra of [['summary', '--sem-valor', '--sem-valor'], ['list', '--sem-valor']]) {
      const invalid = runCli(file, extra);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, '');
    }
    for (const args of [['summary', '--json', '--json'], ['list', '--json'], ['export-csv', '--json']]) {
      const invalid = runCli(file, args);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, '');
    }
    for (const command of ['list', 'export-csv']) {
      const selected = runCli(file, [command, ...filters]);
      assert.equal(selected.status, 0, selected.stderr);
      assert.match(selected.stdout, /today/);
      assert.match(selected.stdout, /limit/);
      assert.doesNotMatch(selected.stdout, /beyond|other/);
    }
    const empty = runCli(file, ['summary', 'expired', ...ref]);
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /Compras: 0[\s\S]*Investimento: R\$ 0\.00\nPróximo vencimento: nenhum/);
    for (const args of [['unknown'], ['all', 'test', 'extra'], ['--within-days', '3651']]) {
      const invalid = runCli(file, ['summary', ...args, ...ref]);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, '');
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});


test('CLI reads catalogs with extra metadata but does not discard it when editing', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-import-metadata-'));
  const file = join(folder, 'storage.json');
  const purchase = {
    id: 'item-1', product: 'Monitor fictício', seller: 'Loja Exemplo',
    purchaseDate: '2026-11-01', warrantyDays: 365, priceCents: 129900,
  };
  try {
    for (const document of [
      { schemaVersion: 1, purchases: [purchase], importSource: 'arquivo fictício' },
      { schemaVersion: 1, purchases: [{ ...purchase, category: 'equipamentos' }] },
    ]) {
      const original = Buffer.from(JSON.stringify(document));
      writeFileSync(file, original);
      const list = runCli(file, ['list', '--as-of', '2026-12-01']);
      assert.equal(list.status, 0, list.stderr);
      assert.match(list.stdout, /Monitor fictício/);
      for (const args of [
        ['edit', 'item-1', 'seller', 'Outra Loja'],
        ['remove', 'item-1'],
        ['add', 'item-2', 'Teclado', 'Loja Exemplo', '2026-12-01', '30', '10000'],
      ]) {
        const result = runCli(file, args);
        assert.equal(result.status, 1, result.stdout);
        assert.equal(result.stdout, '');
        assert.match(result.stderr, /campos desconhecidos/);
        assert.deepEqual(readFileSync(file), original);
      }
    }
    // A standard catalog may omit the optional receipt note and remains editable.
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, purchases: [purchase] }));
    const edit = runCli(file, ['edit', 'item-1', 'seller', 'Outra Loja']);
    assert.equal(edit.status, 0, edit.stderr);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).purchases[0].seller, 'Outra Loja');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI shows exactly one purchase without revealing its receipt or writing files', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-show-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, product] of [['Gear', 'Câmera'], ['gear', 'Outro produto'], ['Gear-2', 'Produto semelhante']]) {
      const add = runCli(file, [
        'add', id, product, 'Loja A', '2024-02-29', '1', '12345', 'Nota privada',
      ]);
      assert.equal(add.status, 0, add.stderr);
    }
    const before = readFileSync(file);
    const check = (date, status, remaining) => {
      const shown = runCli(file, ['show', ' Gear ', '--as-of', date]);
      assert.equal(shown.status, 0, shown.stderr);
      assert.equal(shown.stdout.trim(),
        `Gear | Câmera | Loja A | compra=2024-02-29 | garantia=1 | vencimento=2024-03-01 | dias=${remaining} | status=${status} | R$=123.45`);
    };
    check('2024-03-01', 'expiring', 0);
    check('2024-03-02', 'expired', -1);

    for (const args of [
      [], ['Gear', 'gear'], ['Ge'], ['GEAR'], ['bad/id'],
      ['Gear', '--as-of', '2023-02-29'], ['Gear', '--as-of'],
      ['Gear', '--as-of', '2024-03-01', '--as-of', '2024-03-02'],
      ['Gear', '--within-days', '3'],
    ]) {
      const invalid = runCli(file, ['show', ...args]);
      assert.equal(invalid.status, 1, args.join(' '));
      assert.equal(invalid.stdout, '');
    }
    assert.deepEqual(readFileSync(file), before);
    const empty = join(folder, 'missing', 'storage.json');
    assert.equal(runCli(empty, ['show', 'Gear']).status, 1);
    assert.throws(() => readFileSync(empty), { code: 'ENOENT' });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CSV pode omitir a coluna vendedor sem alterar filtros ou o catálogo', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-cli-'));
  const file = join(folder, 'storage.json');
  try {
    const add = runCli(file, [
      'add', 'item-A', 'Produto A', 'Vendedor reservado', '2026-01-01', '30', '101',
    ]);
    assert.equal(add.status, 0, add.stderr);
    const original = readFileSync(file);
    const flags = ['all', 'Produto A', '--as-of', '2026-01-02'];
    const full = runCli(file, ['export-csv', ...flags]);
    assert.equal(full.status, 0, full.stderr);
    const reduced = runCli(file, ['export-csv', '--sem-vendedor', ...flags]);
    assert.equal(reduced.status, 0, reduced.stderr);
    assert.match(full.stdout, /Vendedor reservado/);
    assert.equal(reduced.stdout, full.stdout.replace('"vendedor",', '').replace('"Vendedor reservado",', ''));
    assert.deepEqual(readFileSync(file), original);
    const privateCsv = runCli(file, ['export-csv', '--sem-vendedor', '--sem-valor', ...flags]);
    assert.equal(privateCsv.status, 0, privateCsv.stderr);
    assert.equal(privateCsv.stdout, reduced.stdout.replace('"valor_centavos",', '').replace(',101,', ','));
    const priceOnly = runCli(file, ['export-csv', '--sem-valor', ...flags]);
    assert.equal(priceOnly.status, 0, priceOnly.stderr);
    assert.deepEqual(readFileSync(file), original);
    assert.match(priceOnly.stdout, /"vendedor"/);
    assert.doesNotMatch(priceOnly.stdout, /"valor_centavos"/);
    for (const command of [['list', '--sem-vendedor'], ['list', '--sem-valor'], ['export-csv', '--sem-valor', '--sem-valor'], ['export-csv', '--sem-vendedor', '--sem-vendedor']]) {
      const invalid = runCli(file, command);
      assert.notEqual(invalid.status, 0);
      assert.equal(invalid.stdout, '');
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('consultas opcionais contam somente compras já feitas na data de referência', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-cli-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, date] of [['limite', '2026-06-10'], ['futura', '2026-06-11']]) {
      const result = runCli(file, ['add', id, 'Produto', 'Loja', date, '2', '101']);
      assert.equal(result.status, 0, result.stderr);
    }
    const original = readFileSync(file);
    const ref = ['--as-of', '2026-06-10'];
    const prior = runCli(file, ['list', ...ref]);
    assert.equal(prior.status, 0, prior.stderr);
    assert.match(prior.stdout, /futura/);
    for (const command of ['list', 'export-csv', 'expiring']) {
      const result = runCli(file, [command, ...ref, '--only-purchased']);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /limite/);
      assert.doesNotMatch(result.stdout, /futura/);
    }
    const result = runCli(file, ['summary', ...ref, '--only-purchased', '--json']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).totalPriceCents, 101);
    assert.equal(JSON.parse(result.stdout).total, 1);
    assert.deepEqual(readFileSync(file), original);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CSV rejects incomplete characters rather than silently replacing catalog text', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-unicode-'));
  const file = join(folder, 'storage.json');
  try {
    const added = runCli(file, ['add', 'item-1', 'Café ☕ 📦', 'Loja', '2026-11-02', '180', '15990']);
    assert.equal(added.status, 0, added.stderr);
    const valid = runCli(file, ['export-csv']);
    assert.equal(valid.status, 0, valid.stderr);
    assert.match(valid.stdout, /Café ☕ 📦/);
    const catalog = JSON.parse(readFileSync(file, 'utf8'));
    catalog.purchases[0].seller = 'Loja \ud800';
    const original = JSON.stringify(catalog);
    writeFileSync(file, original);
    const broken = runCli(file, ['export-csv']);
    assert.equal(broken.status, 1, broken.stderr);
    assert.equal(broken.stdout, '');
    assert.match(broken.stderr, /Unicode incompleto/);
    const omitted = runCli(file, ['export-csv', '--sem-vendedor']);
    assert.equal(omitted.status, 0, omitted.stderr);
    assert.match(omitted.stdout, /Café ☕ 📦/);
    assert.equal(readFileSync(file, 'utf8'), original);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('expiring validates the window before reading the local catalog', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-window-cli-'));
  const file = join(folder, 'storage.json');
  const original = '{catálogo incompleto';
  try {
    writeFileSync(file, original);
    for (const days of ['', 'abc', '9007199254740992']) {
      const result = runCli(file, ['expiring', days, '--by-day-json']);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /dias (deve ser inteiro não negativo|fora do limite)/);
    }
    assert.equal(readFileSync(file, 'utf8'), original);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('expiring filters before grouping without disclosing purchase details', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-expiring-search-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, product] of [['first', 'Câmera compacta'], ['second', 'Teclado']]) {
      const added = runCli(file, ['add', id, product, 'Loja Fictícia', '2026-11-01', '30', '100']);
      assert.equal(added.status, 0, added.stderr);
    }
    const original = readFileSync(file);
    const base = ['--as-of', '2026-11-25'];
    const filtered = runCli(file, ['expiring', '30', 'CA\u0302MERA', ...base, '--by-day-json']);
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.deepEqual(JSON.parse(filtered.stdout), [{ vencimento: '2026-12-01', quantidade: 1 }]);
    const unfiltered = runCli(file, ['expiring', ...base, '--by-day-json']);
    assert.equal(unfiltered.status, 0, unfiltered.stderr);
    assert.deepEqual(JSON.parse(unfiltered.stdout), [{ vencimento: '2026-12-01', quantidade: 2 }]);
    assert.deepEqual(readFileSync(file), original);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('show can return a single warranty as JSON without the receipt note', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-show-json-'));
  const file = join(folder, 'storage.json');
  try {
    const add = runCli(file, ['add', 'a', 'Produto fictício', 'Loja fictícia', '2026-11-02', '30', '15990', 'Nota fictícia']);
    assert.equal(add.status, 0, add.stderr);
    const before = readFileSync(file);
    const result = runCli(file, ['show', 'a', '--json', '--as-of', '2026-12-01']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      id: 'a', product: 'Produto fictício', seller: 'Loja fictícia',
      purchaseDate: '2026-11-02', warrantyDays: 30, priceCents: 15990,
      expiresAt: '2026-12-02', remainingDays: 1, status: 'expiring',
    });
    for (const args of [['show', 'a', '--json', '--json'], ['show', 'missing', '--json']]) {
      const result = runCli(file, args);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('validate checks an existing catalog without disclosing or rewriting its records', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-validate-'));
  const file = join(folder, 'storage.json');
  try {
    assert.notEqual(runCli(file, ['validate']).status, 0);
    assert.equal(existsSync(file), false);
    assert.equal(runCli(file, ['add', 'id', 'PRODUTO_PRIVADO', 'LOJA_PRIVADA',
      '2026-11-01', '90', '12345', 'NOTA_PRIVADA']).status, 0);
    const before = readFileSync(file);
    const valid = runCli(file, ['validate']);
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(valid.stdout.trim(), 'Catálogo válido: 1 compra(s).');
    assert.deepEqual(readFileSync(file), before);
    assert.notEqual(runCli(file, ['validate', 'extra']).status, 0);
    const data = JSON.parse(before);
    data.purchases[0].extra = 'CAMPO_PRIVADO';
    writeFileSync(file, JSON.stringify(data));
    const foreign = readFileSync(file);
    const invalid = runCli(file, ['validate']);
    assert.notEqual(invalid.status, 0);
    assert.equal(invalid.stdout, '');
    assert.doesNotMatch(invalid.stderr, /PRIVAD[OA]/);
    assert.deepEqual(readFileSync(file), foreign);
    const duplicate = JSON.parse(before);
    duplicate.purchases[0].id = 'ID_PRIVADO';
    duplicate.purchases.push({...duplicate.purchases[0]});
    writeFileSync(file, JSON.stringify(duplicate));
    const duplicateBefore = readFileSync(file);
    const repeated = runCli(file, ['validate']);
    assert.notEqual(repeated.status, 0);
    assert.match(repeated.stderr, /identificador duplicado/);
    assert.doesNotMatch(repeated.stderr, /ID_PRIVADO/);
    assert.deepEqual(readFileSync(file), duplicateBefore);
    writeFileSync(file, '{"schemaVersion":1,"purchases":[]}');
    assert.equal(runCli(file, ['validate']).stdout.trim(), 'Catálogo válido: 0 compra(s).');
    writeFileSync(file, '{"bad":"NOTA_PRIVADA",}');
    const malformed = readFileSync(file);
    const failed = runCli(file, ['validate']);
    assert.notEqual(failed.status, 0);
    assert.doesNotMatch(failed.stderr, /NOTA_PRIVADA/);
    assert.deepEqual(readFileSync(file), malformed);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('catalog reads reject directories and POSIX named pipes without waiting', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-file-kind-'));
  try {
    const paths = [folder];
    if (process.platform !== 'win32') {
      const fifo = join(folder, 'fixture-pipe');
      const made = spawnSync('mkfifo', [fifo]);
      assert.equal(made.status, 0);
      paths.push(fifo);
    }
    for (const path of paths) {
      for (const args of [['validate'], ['list']]) {
        const checked = spawnSync(process.execPath, [cliPath, ...args], {
          cwd: root, env: { ...process.env, GX_WARRANTY_CATALOG: path },
          encoding: 'utf8', timeout: 1500,
        });
        assert.equal(checked.error, undefined);
        assert.equal(checked.status, 1);
        assert.equal(checked.stdout, '');
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('all catalog error paths omit private purchase identifiers', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-private-errors-'));
  const file = join(folder, 'storage.json');
  try {
    const id = 'PRIVATE_REFERENCE_123';
    const args = ['add', id, 'Produto', 'Loja', '2026-11-01', '30', '100'];
    assert.equal(runCli(file, args).status, 0);
    const original = readFileSync(file);
    const missing = 'PRIVATE_REFERENCE_456';
    for (const command of [args, ['show', missing], ['edit', missing, 'seller', 'Loja'], ['remove', missing]]) {
      const result = runCli(file, command);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.doesNotMatch(result.stderr, /PRIVATE_REFERENCE/);
    }
    assert.deepEqual(readFileSync(file), original);
    const duplicate = JSON.parse(original);
    duplicate.purchases.push({...duplicate.purchases[0]});
    writeFileSync(file, JSON.stringify(duplicate));
    const before = readFileSync(file);
    for (const command of [['list'], ['summary'], ['expiring'], ['show', id], ['export-csv'], ['validate'], ['remove', id], args]) {
      const result = runCli(file, command);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /duplicado/);
      assert.doesNotMatch(result.stderr, /PRIVATE_REFERENCE/);
      assert.deepEqual(readFileSync(file), before);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('legacy product and seller text cannot emit terminal control sequences', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-terminal-'));
  const file = join(folder, 'storage.json');
  try {
    const product = 'Produto\x1b[2J\x07';
    const seller = 'Loja\x9b31m\x7f';
    const added = runCli(file, ['add', '\tsample\n', product, seller, '2026-11-01', '30', '100']);
    assert.equal(added.status, 0, added.stderr);
    assert.equal(added.stdout, 'Compra cadastrada: sample\n');
    const before = readFileSync(file);
    for (const args of [['list'], ['show', 'sample'], ['expiring', '30', '--as-of', '2026-11-15']]) {
      const result = runCli(file, args);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Produto/);
      assert.match(result.stdout, /Loja/);
      assert.doesNotMatch(result.stdout, /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f]/);
    }
    const json = runCli(file, ['show', 'sample', '--json']);
    assert.equal(json.status, 0, json.stderr);
    assert.doesNotMatch(json.stdout, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
    assert.equal(JSON.parse(json.stdout).product, product);
    assert.equal(JSON.parse(json.stdout).seller, seller);
    const csv = runCli(file, ['export-csv']);
    assert.equal(csv.status, 0, csv.stderr);
    assert.doesNotMatch(csv.stdout, /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f]/);
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('Unicode direction and line controls cannot disguise the rendered warranty', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-unicode-'));
  const file = join(folder, 'storage.json');
  try {
    const product = 'Kit\u202E=001\u202C\u2028Peça 👩‍🔧';
    const seller = '\u2066=Loja\u2069\u2029Local';
    const added = runCli(file, ['add', 'sample', product, seller, '2026-11-01', '30', '100']);
    assert.equal(added.status, 0, added.stderr);
    const before = readFileSync(file);
    const controls = /[\p{Bidi_Control}\u2028\u2029]/u;
    for (const args of [['list'], ['show', 'sample'], ['expiring', '30', '--as-of', '2026-11-15'], ['export-csv']]) {
      const result = runCli(file, args);
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(result.stdout, controls);
      assert.match(result.stdout, /👩‍🔧/u);
    }
    const json = runCli(file, ['show', 'sample', '--json']);
    assert.equal(json.status, 0, json.stderr);
    assert.doesNotMatch(json.stdout, controls);
    assert.equal(JSON.parse(json.stdout).product, product);
    assert.equal(JSON.parse(json.stdout).seller, seller);
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('duplicate JSON members fail closed before reports or catalog writes', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-duplicate-members-'));
  const file = join(folder, 'catalog.json');
  try {
    assert.equal(runCli(file, ['add', 'sample', 'Produto', 'Loja', '2026-12-01', '30', '100']).status, 0);
    const original = readFileSync(file, 'utf8');
    const malformed = [
      original.replace('"schemaVersion": 1', '"schemaVersion": 1, "schemaVersion": 1'),
      original.replace('"priceCents": 100', '"priceCents": 200, "price\\u0043ents": 100'),
      original.replace('"product": "Produto"', '"product": "MarcadorConfidencial", "product": "Produto"'),
      original.replace('"purchases": [', '"metadata": [{"tag": 1, "tag": 2}], "purchases": ['),
    ];
    for (const content of malformed) {
      writeFileSync(file, content);
      const destination = join(folder, 'backup.json');
      for (const args of [['validate'], ['list'], ['export-csv'], ['summary'], ['backup', destination],
        ['edit', 'sample', 'seller', 'Nova Loja'], ['remove', 'sample', '--simular']]) {
        const result = runCli(file, args);
        assert.equal(result.status, 1, args.join(' '));
        assert.equal(result.stdout, '');
        assert.doesNotMatch(result.stderr, /MarcadorConfidencial/);
        if (args[0] !== 'backup') assert.match(result.stderr, /campos JSON duplicados/);
        assert.equal(readFileSync(file, 'utf8'), content);
        assert.equal(existsSync(destination), false);
        assert.equal(existsSync(file + '.lock'), false);
      }
    }
    // Repeated keys across distinct objects and JSON-like strings are valid.
    writeFileSync(file, original);
    assert.equal(runCli(file, ['add', 'second', 'Texto { "id": "id" }', 'Loja', '2026-12-01', '30', '100']).status, 0);
    assert.match(runCli(file, ['validate']).stdout, /2 compra/);
    assert.match(runCli(file, ['list']).stdout, /Texto \{ "id": "id" \}/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('CLI expiration interval works across all reports without changing the catalog', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-range-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, days] of [['before', '0'], ['start', '1'], ['end', '3'], ['after', '4']]) {
      assert.equal(runCli(file, ['add', id, 'Produto ' + id, 'Loja', '2026-12-30', days, '100']).status, 0);
    }
    const before = readFileSync(file);
    const options = ['--as-of', '2026-12-31', '--expires-between', '2026-12-31', '2027-01-02'];
    for (const command of ['list', 'export-csv', 'expiring']) {
      const out = runCli(file, [command, ...options]);
      assert.equal(out.status, 0, out.stderr);
      assert.match(out.stdout, /start/);
      assert.match(out.stdout, /end/);
      assert.doesNotMatch(out.stdout, /before|after/);
    }
    const summary = runCli(file, ['summary', '--json', ...options]);
    assert.equal(summary.status, 0, summary.stderr);
    assert.equal(JSON.parse(summary.stdout).total, 2);
    const grouped = runCli(file, ['expiring', '--by-day-json', ...options]);
    assert.equal(grouped.status, 0, grouped.stderr);
    assert.deepEqual(JSON.parse(grouped.stdout), [
      { vencimento: '2026-12-31', quantidade: 1 }, { vencimento: '2027-01-02', quantidade: 1 },
    ]);
    for (const invalid of [['--expires-between'], ['--expires-between', '2026-12-31'],
      ['--expires-between', '2027-01-02', '2026-12-31'],
      ['--expires-between', '2026-02-30', '2027-01-02'],
      [...options, '--expires-between', '2026-12-31', '2027-01-02']]) {
      const out = runCli(file, ['list', ...invalid]);
      assert.equal(out.status, 1);
      assert.equal(out.stdout, '');
    }
    assert.deepEqual(readFileSync(file), before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('monthly summary groups filtered expiration dates privately and preserves source', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-monthly-'));
  const file = join(folder, 'storage.json');
  try {
    for (const [id, date, days] of [
      ['private-old', '2026-12-01', '29'],
      ['private-today', '2026-12-01', '30'],
      ['private-next', '2026-12-01', '31'],
      ['private-later', '2026-12-01', '62'],
      ['private-future', '2027-01-01', '0'],
    ]) {
      assert.equal(runCli(file, ['add', id, 'Produto Privado', 'Loja Privada', date, days, '12345', 'Nota Privada']).status, 0);
    }
    const before = readFileSync(file);
    const options = ['--as-of', '2026-12-31', '--within-days', '1', '--by-month-json'];
    const report = runCli(file, ['summary', ...options]);
    assert.equal(report.status, 0, report.stderr);
    assert.deepEqual(JSON.parse(report.stdout), [
      { mes: '2026-12', total: 2, active: 1, expiring: 1, expired: 1 },
      { mes: '2027-01', total: 2, active: 2, expiring: 2, expired: 0 },
      { mes: '2027-02', total: 1, active: 1, expiring: 0, expired: 0 },
    ]);
    assert.doesNotMatch(report.stdout, /private|Privad|12345|price|nextExpiration/);
    const filtered = runCli(file, ['summary', 'expiring', 'privado', ...options,
      '--only-purchased', '--expires-between', '2027-01-01', '2027-01-01']);
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.deepEqual(JSON.parse(filtered.stdout), [
      { mes: '2027-01', total: 1, active: 1, expiring: 1, expired: 0 },
    ]);
    assert.deepEqual(JSON.parse(runCli(file, ['summary', 'all', 'inexistente', ...options]).stdout), []);
    for (const arg of ['--by-month-json', '--json', '--somente-contagens', '--sem-valor']) {
      const invalid = runCli(file, ['summary', ...options, arg]);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, '');
    }
    assert.equal(runCli(file, ['list', '--by-month-json']).status, 1);
    assert.deepEqual(readFileSync(file), before);
    // A malformed record outside the filter must still stop the query.
    const invalidCatalog = JSON.parse(before);
    invalidCatalog.purchases[0].priceCents = -1;
    writeFileSync(file, JSON.stringify(invalidCatalog));
    const invalidBytes = readFileSync(file);
    const invalid = runCli(file, ['summary', 'expiring', ...options, '--expires-between', '2027-01-01', '2027-01-01']);
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, '');
    assert.deepEqual(readFileSync(file), invalidBytes);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('receipt coverage aggregates filtered statuses without leaking data or modifying catalog', () => {
  const folder = mkdtempSync(join(tmpdir(), 'gx-warranty-receipt-coverage-'));
  const file = join(folder, 'storage.json');
  const receipt = join(folder, 'private-receipt.bin');
  try {
    writeFileSync(receipt, 'synthetic receipt marker');
    for (const [id, days] of [['private-old', '0'], ['private-today', '1'], ['private-next', '2'], ['private-later', '40']]) {
      assert.equal(runCli(file, ['add', id, 'Private Product', 'Private Seller', '2026-12-30', days, '12345', 'Private Note']).status, 0);
    }
    for (const id of ['private-old', 'private-next']) assert.equal(runCli(file, ['attach', id, receipt]).status, 0);
    const before = readFileSync(file);
    const opts = ['--as-of', '2026-12-31', '--within-days', '1', '--receipt-coverage-json'];
    const output = runCli(file, ['summary', ...opts]);
    assert.equal(output.status, 0, output.stderr);
    assert.deepEqual(JSON.parse(output.stdout), {
      total: 4, attached: 2, missing: 2,
      byStatus: { expired: { attached: 1, missing: 0 }, expiring: { attached: 1, missing: 1 }, valid: { attached: 0, missing: 1 } },
    });
    assert.doesNotMatch(output.stdout, /private|Private|12345|synthetic|receipt marker|2026-/);
    const filtered = runCli(file, ['summary', 'expiring', 'private', ...opts, '--expires-between', '2027-01-01', '2027-01-01']);
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.deepEqual(JSON.parse(filtered.stdout), {
      total: 1, attached: 1, missing: 0,
      byStatus: { expired: { attached: 0, missing: 0 }, expiring: { attached: 1, missing: 0 }, valid: { attached: 0, missing: 0 } },
    });
    const empty = runCli(file, ['summary', 'all', 'absent', ...opts]);
    assert.equal(empty.status, 0, empty.stderr);
    assert.deepEqual(JSON.parse(empty.stdout), {
      total: 0, attached: 0, missing: 0,
      byStatus: { expired: { attached: 0, missing: 0 }, expiring: { attached: 0, missing: 0 }, valid: { attached: 0, missing: 0 } },
    });
    for (const option of ['--receipt-coverage-json', '--by-month-json', '--json', '--sem-valor', '--somente-contagens']) {
      const invalid = runCli(file, ['summary', ...opts, option]);
      assert.equal(invalid.status, 1);
      assert.equal(invalid.stdout, '');
    }
    assert.equal(runCli(file, ['list', '--receipt-coverage-json']).status, 1);
    assert.deepEqual(readFileSync(file), before);
    const malformed = JSON.parse(before);
    malformed.purchases[0].priceCents = -1;
    writeFileSync(file, JSON.stringify(malformed));
    const bytes = readFileSync(file);
    const invalid = runCli(file, ['summary', 'valid', ...opts]);
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, '');
    assert.deepEqual(readFileSync(file), bytes);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
