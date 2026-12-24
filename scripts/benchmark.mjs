import { performance } from 'node:perf_hooks';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveCatalog, loadCatalog } from '../src/storage.js';
import { summarizeWarranties } from '../src/catalog.js';
import { exportWarrantiesCsv } from '../src/export.js';

const dir = await mkdtemp(join(tmpdir(), 'gx-benchmark-'));
try {
  for (const size of [100, 1000, 3000]) {
    const records = Array.from({ length: size }, (_, i) => ({
      id: 'id' + i, product: 'Item ficticio', seller: 'Loja', purchaseDate: '2026-12-01',
      warrantyDays: 30, priceCents: 100, receiptNote: '',
    }));
    const file = join(dir, 'catalog.json');
    await saveCatalog(records, file);
    const times = [];
    for (let i = 0; i < 6; i++) {
      const start = performance.now();
      const catalog = await loadCatalog(file);
      const today = new Date('2026-12-24T00:00:00Z');
      const summary = summarizeWarranties(catalog, today);
      const csv = exportWarrantiesCsv(catalog, { today });
      if (!csv.includes('Item ficticio') || summary.total !== size) throw new Error('invalid benchmark result');
      if (i) times.push(performance.now() - start);
    }
    times.sort((a,b) => a-b);
    console.log(size + ' registros: mediana ' + times[2].toFixed(2) + ' ms (5 amostras de leitura + resumo + CSV)');
  }
} finally { await rm(dir, { recursive: true, force: true }); }
