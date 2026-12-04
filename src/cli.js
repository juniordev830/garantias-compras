#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { addPurchase, updatePurchase, listWarranties, removePurchase, summarizeWarranties } from './catalog.js';
import { loadCatalog, updateCatalog } from './storage.js';
import { exportWarrantiesCsv } from './export.js';

const HELP = [
  'Garantias e Compras — uso:',
  '  node src/cli.js add ID PRODUTO VENDEDOR AAAA-MM-DD DIAS PRECO-CENTAVOS [NOTA]',
  '  node src/cli.js list [all|valid|expiring|expired] [BUSCA]',
  '  node src/cli.js edit ID CAMPO VALOR',
  '  node src/cli.js expiring [DIAS]',
  '  node src/cli.js summary',
  '  node src/cli.js export-csv  # CSV no terminal; redirecione para arquivo local',
  '  node src/cli.js remove ID',
  '',
  'Os dados são locais. Não cole dados reais ou pessoais em repositórios.',
].join('\n');

function parseInteger(value, label) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new RangeError(label + ' deve ser inteiro não negativo');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new RangeError(label + ' fora do limite');
  return parsed;
}

function formatMoney(cents) {
  return (cents / 100).toFixed(2);
}

function display(items) {
  if (!items.length) {
    console.log('Nenhuma compra encontrada.');
    return;
  }
  for (const entry of items) {
    console.log(
      [entry.id, entry.product, entry.seller,
        'vencimento=' + entry.expiresAt,
        'dias=' + entry.remainingDays,
        'status=' + entry.status,
        'R$=' + formatMoney(entry.priceCents)].join(' | '),
    );
  }
}

export async function run(args) {
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help') {
    console.log(HELP);
    return;
  }

  switch (command) {
    case 'add': {
      if (rest.length < 6 || rest.length > 7) throw new RangeError('uso: add ' + HELP.split('\n')[1]);
      const [id, product, seller, purchaseDate, days, priceCents, receiptNote = ''] = rest;
      await updateCatalog((catalog) => addPurchase(catalog, {
        id, product, seller, purchaseDate, receiptNote,
        warrantyDays: parseInteger(days, 'dias'),
        priceCents: parseInteger(priceCents, 'preço'),
      }));
      console.log('Compra cadastrada: ' + id);
      return;
    }
    case 'edit': {
      if (rest.length !== 3) throw new RangeError('uso: edit ID CAMPO VALOR');
      const [id, field, rawValue] = rest;
      const editableFields = new Set([
        'product', 'seller', 'purchaseDate', 'warrantyDays',
        'priceCents', 'receiptNote',
      ]);
      if (!editableFields.has(field)) {
        throw new RangeError('campo inválido. Use product, seller, purchaseDate, warrantyDays, priceCents ou receiptNote');
      }
      const value = field === 'warrantyDays' || field === 'priceCents'
        ? parseInteger(rawValue, field)
        : rawValue;
      await updateCatalog((catalog) => updatePurchase(catalog, id, { [field]: value }));
      console.log('Compra atualizada: ' + id + ' (' + field + ')');
      return;
    }
    case 'remove': {
      if (rest.length !== 1) throw new RangeError('uso: remove ID');
      await updateCatalog((catalog) => removePurchase(catalog, rest[0]));
      console.log('Compra removida: ' + rest[0]);
      return;
    }
    case 'list': {
      if (rest.length > 2) throw new RangeError('uso: list [status] [busca]');
      display(listWarranties(await loadCatalog(), {
        status: rest[0] || 'all',
        query: rest[1] || '',
      }));
      return;
    }
    case 'expiring': {
      if (rest.length > 1) throw new RangeError('uso: expiring [dias]');
      display(listWarranties(await loadCatalog(), {
        status: 'expiring',
        withinDays: rest[0] ? parseInteger(rest[0], 'dias') : 30,
      }));
      return;
    }
    case 'export-csv': {
      if (rest.length) throw new RangeError('uso: export-csv');
      process.stdout.write(exportWarrantiesCsv(await loadCatalog()));
      return;
    }
    case 'summary': {
      if (rest.length) throw new RangeError('uso: summary');
      const summary = summarizeWarranties(await loadCatalog());
      console.log('Compras: ' + summary.total);
      console.log('Ativas: ' + summary.active);
      console.log('Vencendo: ' + summary.expiring);
      console.log('Vencidas: ' + summary.expired);
      console.log('Investimento: R$ ' + formatMoney(summary.totalPriceCents));
      console.log('Próximo vencimento: ' + (summary.nextExpiration || 'nenhum'));
      return;
    }
    default:
      throw new RangeError('comando inválido. Consulte help.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch((error) => {
    console.error('Erro: ' + error.message);
    process.exitCode = 1;
  });
}
