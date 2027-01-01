import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, mkdir, symlink } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCatalog, updateCatalog } from '../src/storage.js';
import { addPurchase } from '../src/catalog.js';

const exec = promisify(execFile);
const args = (id) => ['add', id, 'Monitor', 'Loja A', '2026-11-01', '365', '10000'];
const purchase = {
  id: 'original', product: 'Monitor', seller: 'Loja A',
  purchaseDate: '2026-11-01', warrantyDays: 365, priceCents: 10000,
};

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function withCatalog(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'gx-warranty-concurrent-'));
  const file = join(dir, 'catalog.json');
  const cli = (...command) => exec(process.execPath, ['src/cli.js', ...command], {
    env: { ...process.env, GX_WARRANTY_CATALOG: file },
    timeout: 10_000,
  });
  try {
    await fn(file, cli);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('CLI não grava com atualizador ativo, mas consultas continuam disponíveis', async () => {
  await withCatalog(async (file, cli) => {
    await cli(...args('existente'));
    const before = await readFile(file, 'utf8');
    const entered = deferred();
    const resume = deferred();
    const pending = updateCatalog(async (entries) => {
      entered.resolve();
      await resume.promise;
      return addPurchase(entries, purchase);
    }, file);
    try {
      await Promise.race([entered.promise, pending]);
      for (const command of [args('mais-um'), ['edit', 'existente', 'seller', 'Outra'], ['remove', 'existente']]) {
        await assert.rejects(cli(...command), { stderr: /catálogo em uso/ });
      }
      assert.equal(await readFile(file, 'utf8'), before);
      assert.match((await cli('list')).stdout, /existente/);
    } finally {
      resume.resolve();
      await pending;
    }
    await cli('edit', 'existente', 'seller', 'Outra');
    await cli(...args('mais-um'));
    await cli('remove', 'original');
    assert.deepEqual((await loadCatalog(file)).map(({ id, seller }) => [id, seller]), [
      ['existente', 'Outra'], ['mais-um', 'Loja A'],
    ]);
  });
});

test('nenhum cadastro confirmado é perdido entre processos concorrentes', async () => {
  await withCatalog(async (file, cli) => {
    const ids = Array.from({ length: 12 }, (_, n) => 'item-' + n);
    const results = await Promise.allSettled(ids.map((id) => cli(...args(id))));
    const confirmed = [];
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.status === 'fulfilled') confirmed.push(ids[i]);
      else assert.match(result.reason.stderr, /catálogo em uso/);
    }
    assert.ok(confirmed.length > 0);
    assert.deepEqual((await loadCatalog(file)).map(({ id }) => id).sort(), confirmed.sort());

    for (const id of ids.filter((id) => !confirmed.includes(id))) {
      await cli(...args(id));
    }
    assert.deepEqual((await loadCatalog(file)).map(({ id }) => id).sort(), ids.sort());
  });
});

test('uma mutação inválida libera a trava sem mudar o catálogo', async () => {
  await withCatalog(async (file, cli) => {
    await cli(...args('existente'));
    const before = await readFile(file, 'utf8');
    await assert.rejects(cli('remove', 'ausente'));
    assert.equal(await readFile(file, 'utf8'), before);
    await cli('remove', 'existente');
    assert.deepEqual(await loadCatalog(file), []);
  });
});

test('CLI recusa segmentos .. antes de normalizar caminho de mutação e simulação', async () => {
  await withCatalog(async (file, cli) => {
    await cli(...args('existente'));
    const before = await readFile(file, 'utf8');
    const alias = file.replace(/catalog\.json$/, 'ausente/../catalog.json');
    const invoke = (...command) => exec(process.execPath, ['src/cli.js', ...command], {
      env: { ...process.env, GX_WARRANTY_CATALOG: alias },
      timeout: 10_000,
    });
    for (const command of [args('novo'), ['edit', 'existente', 'seller', 'Outra'],
      ['remove', 'existente'], ['remove', 'existente', '--simular']]) {
      await assert.rejects(invoke(...command), { stderr: /segmentos \.\./ });
      assert.equal(await readFile(file, 'utf8'), before);
    }
    await cli(...args('novo'));
    assert.equal((await loadCatalog(file)).length, 2);
  });
});

test('CLI recusa travessia de pai por link simbólico sem alterar nenhum catálogo', { skip: process.platform === 'win32' }, async () => {
  await withCatalog(async (file, cli) => {
    await cli(...args('existente'));
    const base = dirname(file);
    const before = await readFile(file);
    const other = join(base, 'outra');
    const nested = join(other, 'filha');
    await mkdir(nested, { recursive: true });
    await symlink(nested, join(base, 'atalho'), 'dir');
    const otherCatalog = join(other, 'catalog.json');
    await exec(process.execPath, ['src/cli.js', ...args('outro')], {
      env: { ...process.env, GX_WARRANTY_CATALOG: otherCatalog }, timeout: 10_000,
    });
    const otherBefore = await readFile(otherCatalog);
    await assert.rejects(exec(process.execPath, ['src/cli.js', 'remove', 'existente'], {
      env: { ...process.env, GX_WARRANTY_CATALOG: base + '/atalho/../catalog.json' },
      timeout: 10_000,
    }), { stderr: /segmentos \.\./ });
    assert.deepEqual(await readFile(file), before);
    assert.deepEqual(await readFile(otherCatalog), otherBefore);
  });
});
