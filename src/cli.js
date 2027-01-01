#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { addPurchase, updatePurchase, listWarranties, removePurchase, summarizeWarranties,
  summarizeReceiptCoverage, getWarranty, parseCalendarDate, parsePurchaseId, WARRANTY_STATUSES } from './catalog.js';
import { loadCatalog, updateCatalog, validateStoredCatalog, backupCatalog, previewCatalogUpdate } from './storage.js';
import { exportWarrantiesCsv } from './export.js';
import { readReceipt, extractReceipt } from './receipt.js';
import { neutralizeReportControls, escapeReportControls } from './report-text.js';

const HELP = [
  'Garantias e Compras — uso:',
  '  node src/cli.js add ID PRODUTO VENDEDOR AAAA-MM-DD DIAS PRECO-CENTAVOS [NOTA]',
  '  node src/cli.js list [all|valid|expiring|expired] [BUSCA] [--as-of AAAA-MM-DD] [--within-days DIAS]',
  '  node src/cli.js show ID [--as-of AAAA-MM-DD] [--json]',
  '  node src/cli.js edit ID CAMPO VALOR [CAMPO VALOR ...]',
  '  node src/cli.js expiring [DIAS] [BUSCA] [--as-of AAAA-MM-DD] [--by-day|--by-day-json]',
  '  node src/cli.js summary [STATUS] [BUSCA] [--as-of AAAA-MM-DD] [--within-days DIAS] [--json] [--sem-valor] [--somente-contagens] [--by-month-json] [--receipt-coverage-json]',
  '  node src/cli.js export-csv [STATUS] [BUSCA] [--as-of AAAA-MM-DD] [--within-days DIAS] [--sem-vendedor] [--sem-valor]',
  '  node src/cli.js remove ID [--simular]',
  '  node src/cli.js validate',
  '  node src/cli.js backup DESTINO',
  '  node src/cli.js attach ID ARQUIVO',
  '  node src/cli.js extract-receipt ID DESTINO',
  '  node src/cli.js detach ID',
  '',
  'Use --expires-between INICIO FIM (AAAA-MM-DD, inclusive) em list, expiring, summary ou export-csv.',
  'Use --only-purchased em list, expiring, summary ou export-csv para excluir compras posteriores à data de referência.',
  'Use -- antes de uma busca que comece com --, após as opções de consulta.',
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

function readQueryArgs(args, { allowByDay = false, allowWithinDays = false, allowJson = false, allowCsvColumns = false, allowOmitPrice = allowCsvColumns, allowOnlyPurchased = false, allowCountsOnly = false, allowByMonth = false, allowReceiptCoverage = false } = {}) {
  let today;
  let byDay;
  let withinDays;
  let expiresBetween;
  let json = false;
  let omitSeller = false;
  let omitPrice = false;
  let onlyPurchased = false;
  let countsOnly = false;
  let byMonth = false;
  let receiptCoverage = false;
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (allowOnlyPurchased && args[i] === '--expires-between') {
      if (expiresBetween !== undefined || i + 2 >= args.length) {
        throw new RangeError('Use --expires-between INICIO FIM uma única vez');
      }
      expiresBetween = [args[++i], args[++i]];
      if (parseCalendarDate(expiresBetween[0]) > parseCalendarDate(expiresBetween[1])) {
        throw new RangeError('intervalo de vencimento invertido');
      }
      continue;
    }
    if (allowOnlyPurchased && args[i] === '--only-purchased') {
      if (onlyPurchased) throw new RangeError('Use --only-purchased uma única vez');
      onlyPurchased = true;
      continue;
    }
    if (allowByDay && (args[i] === '--by-day' || args[i] === '--by-day-json')) {
      if (byDay) throw new RangeError('Escolha --by-day ou --by-day-json uma única vez');
      byDay = args[i];
      continue;
    }
    if (allowReceiptCoverage && args[i] === '--receipt-coverage-json') {
      if (receiptCoverage) throw new RangeError('Use --receipt-coverage-json uma única vez');
      receiptCoverage = true;
      continue;
    }
    if (allowByMonth && args[i] === '--by-month-json') {
      if (byMonth) throw new RangeError('Use --by-month-json uma única vez');
      byMonth = true;
      continue;
    }
    if (allowCountsOnly && args[i] === '--somente-contagens') {
      if (countsOnly) throw new RangeError('Use --somente-contagens uma única vez');
      countsOnly = true;
      continue;
    }
    if (allowOmitPrice && args[i] === '--sem-valor') {
      if (omitPrice) throw new RangeError('Use --sem-valor uma única vez');
      omitPrice = true;
      continue;
    }
    if (allowCsvColumns && args[i] === '--sem-vendedor') {
      if (omitSeller) throw new RangeError('Use --sem-vendedor uma única vez');
      omitSeller = true;
      continue;
    }
    if (allowJson && args[i] === '--json') {
      if (json) throw new RangeError('Use --json uma única vez');
      json = true;
      continue;
    }
    if (allowWithinDays && args[i] === '--within-days') {
      if (withinDays !== undefined || i + 1 >= args.length) {
        throw new RangeError('Use --within-days DIAS uma única vez');
      }
      withinDays = parseInteger(args[++i], 'dias');
      continue;
    }
    if (args[i] !== '--as-of') {
      if (args[i].startsWith('--')) {
        throw new RangeError('opção de consulta desconhecida. Consulte help.');
      }
      positionals.push(args[i]);
      continue;
    }
    if (today !== undefined || i + 1 >= args.length) {
      throw new RangeError('Use --as-of AAAA-MM-DD uma única vez');
    }
    today = parseCalendarDate(args[++i]);
  }
  return { positionals, today, byDay, withinDays, json, omitSeller, omitPrice, onlyPurchased, countsOnly, expiresBetween, byMonth, receiptCoverage };
}

function formatMoney(cents) {
  return (cents / 100).toFixed(2);
}

// Stored legacy text may contain terminal escape/control characters.
function singleLine(value) {
  return neutralizeReportControls(value.replace(/\r\n/g, ' '));
}

function display(items, { showPurchaseDetails = false } = {}) {
  if (!items.length) {
    console.log('Nenhuma compra encontrada.');
    return;
  }
  for (const entry of items) {
    console.log(
      [entry.id, singleLine(entry.product), singleLine(entry.seller),
        ...(showPurchaseDetails ? ['compra=' + entry.purchaseDate, 'garantia=' + entry.warrantyDays] : []),
        'vencimento=' + entry.expiresAt,
        'dias=' + entry.remainingDays,
        'status=' + entry.status,
        'R$=' + formatMoney(entry.priceCents)].join(' | '),
    );
  }
}

function displayExpirationsByDay(items, format) {
  const counts = new Map();
  for (const { expiresAt } of items) {
    counts.set(expiresAt, (counts.get(expiresAt) ?? 0) + 1);
  }
  if (format === '--by-day-json') {
    console.log(JSON.stringify(Array.from(counts, ([vencimento, quantidade]) => ({
      vencimento, quantidade,
    }))));
    return;
  }
  if (!items.length) return display(items);
  for (const [date, count] of counts) {
    console.log(date + ' | ' + count + (count === 1 ? ' garantia' : ' garantias'));
  }
}

// The input is already validated, filtered and sorted chronologically.
function summarizeByMonth(items) {
  const months = new Map();
  for (const item of items) {
    // Remove the day rather than truncating to seven characters, preserving legacy extended years.
    const mes = item.expiresAt.slice(0, -3);
    if (!months.has(mes)) months.set(mes, { mes, total: 0, active: 0, expiring: 0, expired: 0 });
    const counts = months.get(mes);
    counts.total++;
    if (item.status === 'expired') counts.expired++;
    else {
      counts.active++;
      if (item.status === 'expiring') counts.expiring++;
    }
  }
  return [...months.values()];
}

function displaySummary(summary) {
  console.log('Compras: ' + summary.total);
  console.log('Ativas: ' + summary.active);
  console.log('Vencendo: ' + summary.expiring);
  console.log('Vencidas: ' + summary.expired);
  if (summary.totalPriceCents !== undefined) console.log('Investimento: R$ ' + formatMoney(summary.totalPriceCents));
  if (summary.nextExpiration !== undefined) console.log('Próximo vencimento: ' + (summary.nextExpiration || 'nenhum'));
}

export async function run(args) {
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help') {
    console.log(HELP);
    return;
  }

  switch (command) {
    case 'backup': {
      if (rest.length !== 1) throw new RangeError('uso: backup DESTINO');
      try {
        await backupCatalog(rest[0]);
      } catch {
        throw new Error('backup recusado; confira o catálogo e indique destino inexistente em pasta local existente');
      }
      console.log('Backup completo; catálogo original preservado.');
      return;
    }
    case 'validate': {
      if (rest.length !== 0) throw new RangeError('uso: validate');
      try {
        const count = await validateStoredCatalog();
        console.log('Catálogo válido: ' + count + ' compra(s).');
      } catch (error) {
        // Avoid leaking file paths or record identifiers to shared logs.
        if (error.code === 'ENOENT') throw new Error('arquivo do catálogo não encontrado');
        if (error.code) throw new Error('não foi possível ler o catálogo');
        if (error instanceof RangeError || error instanceof SyntaxError ||
            error instanceof TypeError) throw error;
        throw new Error('não foi possível validar o catálogo');
      }
      return;
    }
    case 'add': {
      if (rest.length < 6 || rest.length > 7) throw new RangeError('uso: add ' + HELP.split('\n')[1]);
      const [rawId, product, seller, purchaseDate, days, priceCents, receiptNote = ''] = rest;
      const id = parsePurchaseId(rawId);
      await updateCatalog((catalog) => addPurchase(catalog, {
        id, product, seller, purchaseDate, receiptNote,
        warrantyDays: parseInteger(days, 'dias'),
        priceCents: parseInteger(priceCents, 'preço'),
      }));
      console.log('Compra cadastrada: ' + id);
      return;
    }
    case 'edit': {
      const [rawId, ...pairs] = rest;
      if (pairs.length < 2 || pairs.length % 2 !== 0) {
        throw new RangeError('uso: edit ID CAMPO VALOR [CAMPO VALOR ...]');
      }
      const id = parsePurchaseId(rawId);
      const editableFields = new Set([
        'product', 'seller', 'purchaseDate', 'warrantyDays',
        'priceCents', 'receiptNote',
      ]);
      const changes = {};
      for (let i = 0; i < pairs.length; i += 2) {
        const [field, rawValue] = [pairs[i], pairs[i + 1]];
        if (!editableFields.has(field)) {
          throw new RangeError('campo inválido. Use product, seller, purchaseDate, warrantyDays, priceCents ou receiptNote');
        }
        if (Object.hasOwn(changes, field)) {
          throw new RangeError('campo repetido: ' + field);
        }
        changes[field] = field === 'warrantyDays' || field === 'priceCents'
          ? parseInteger(rawValue, field)
          : rawValue;
      }
      await updateCatalog((catalog) => updatePurchase(catalog, id, changes));
      console.log('Compra atualizada: ' + id + ' (' + Object.keys(changes).join(', ') + ')');
      return;
    }
    case 'attach':
    case 'detach':
    case 'extract-receipt': {
      if (rest.length !== (command === 'detach' ? 1 : 2)) {
        throw new RangeError('argumentos de comprovante inválidos; consulte help');
      }
      const id = parsePurchaseId(rest[0]);
      try {
        const find = (catalog) => {
          const purchase = catalog.find((item) => item.id === id);
          if (!purchase) throw new Error('compra não encontrada');
          return purchase;
        };
        if (command === 'extract-receipt') {
          const purchase = find(await loadCatalog());
          if (!purchase.receiptAttachment) throw new Error('compra sem comprovante');
          await extractReceipt(purchase.receiptAttachment, rest[1]);
        } else {
          await updateCatalog(async (catalog) => {
            const purchase = find(catalog);
            if (command === 'attach' && purchase.receiptAttachment) throw new Error('compra já possui comprovante');
            if (command === 'detach' && !purchase.receiptAttachment) throw new Error('compra sem comprovante');
            const receiptAttachment = command === 'attach' ? await readReceipt(rest[1]) : undefined;
            return updatePurchase(catalog, id, { receiptAttachment });
          });
        }
      } catch {
        throw new Error('operação de comprovante recusada; confira compra, limites, arquivo e destino');
      }
      console.log('Operação de comprovante concluída.');
      return;
    }
    case 'remove': {
      const preview = rest.length === 2 && rest[1] === '--simular';
      if (rest.length !== 1 && !preview) throw new RangeError('uso: remove ID [--simular]');
      const id = parsePurchaseId(rest[0]);
      if (preview) {
        let hasReceipt = false;
        await previewCatalogUpdate((catalog) => {
          hasReceipt = Boolean(catalog.find((item) => item.id === id)?.receiptAttachment);
          return removePurchase(catalog, id);
        });
        console.log('Simulação: 1 compra seria removida' + (hasReceipt ? ' (com comprovante)' : '') + '; catálogo não alterado.');
        return;
      }
      await updateCatalog((catalog) => removePurchase(catalog, id));
      console.log('Compra removida: ' + id);
      return;
    }
    case 'show': {
      const { positionals, today, json } = readQueryArgs(rest, { allowJson: true });
      if (positionals.length !== 1) {
        throw new RangeError('uso: show ID [--as-of AAAA-MM-DD] [--json]');
      }
      const id = parsePurchaseId(positionals[0]);
      const purchase = (await loadCatalog()).find((item) => item.id === id);
      if (!purchase) throw new RangeError('compra não encontrada');
      const warranty = getWarranty(purchase, today);
      if (json) {
        const { id, product, seller, purchaseDate, warrantyDays, priceCents,
          expiresAt, remainingDays, status } = warranty;
        console.log(escapeReportControls(JSON.stringify({ id, product, seller, purchaseDate, warrantyDays, priceCents,
          expiresAt, remainingDays, status })));
      } else {
        display([warranty], { showPurchaseDetails: true });
      }
      return;
    }
    case 'list':
    case 'export-csv':
    case 'summary': {
      const { positionals, today, withinDays, json, omitSeller, omitPrice, onlyPurchased, countsOnly, expiresBetween, byMonth, receiptCoverage } = readQueryArgs(rest, {
        allowWithinDays: true, allowJson: command === 'summary', allowCsvColumns: command === 'export-csv', allowOmitPrice: command !== 'list',
        allowOnlyPurchased: true, allowCountsOnly: command === 'summary', allowByMonth: command === 'summary', allowReceiptCoverage: command === 'summary',
      });
      if (positionals.length > 2 || (command !== 'list' && positionals.length &&
          !WARRANTY_STATUSES.includes(positionals[0]))) {
        throw new RangeError('uso: ' + command + ' [status] [busca] [--as-of AAAA-MM-DD] [--within-days DIAS]');
      }
      if ((byMonth || receiptCoverage) && (json || omitPrice || countsOnly || (byMonth && receiptCoverage))) {
        throw new RangeError('o resumo agregado já fornece somente contagens em JSON; não combine formatos');
      }
      const options = { status: positionals[0] || 'all', query: positionals[1] || '', today, withinDays, onlyPurchased, expiresBetween };
      const catalog = await loadCatalog();
      if (command === 'list') display(listWarranties(catalog, options));
      else if (command === 'export-csv') process.stdout.write(exportWarrantiesCsv(catalog, { ...options, omitSeller, omitPrice }));
      else if (byMonth) console.log(JSON.stringify(summarizeByMonth(listWarranties(catalog, options))));
      else if (receiptCoverage) console.log(JSON.stringify(summarizeReceiptCoverage(catalog, options)));
      else {
        const result = summarizeWarranties(catalog, today, options);
        // Explicit allowlist: future summary details must not leak into counts-only output.
        const { total, active, expiring, expired } = result;
        const summary = countsOnly ? { total, active, expiring, expired } : result;
        if (omitPrice && !countsOnly) delete summary.totalPriceCents;
        if (json) console.log(JSON.stringify(summary));
        else displaySummary(summary);
      }
      return;
    }
    case 'expiring': {
      const { positionals, today, byDay, onlyPurchased, expiresBetween } = readQueryArgs(rest, { allowByDay: true, allowOnlyPurchased: true });
      if (positionals.length > 2) {
        throw new RangeError('uso: expiring [dias] [busca] [--as-of AAAA-MM-DD] [--by-day|--by-day-json]');
      }
      const withinDays = positionals.length ? parseInteger(positionals[0], 'dias') : 30;
      const items = listWarranties(await loadCatalog(), {
        status: 'expiring',
        query: positionals[1] ?? '',
        withinDays,
        today, onlyPurchased, expiresBetween,
      });
      if (byDay) displayExpirationsByDay(items, byDay);
      else display(items);
      return;
    }
    default:
      throw new RangeError('comando inválido. Consulte help.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch((error) => {
    console.error('Erro: ' + (error.code ? 'falha de acesso a arquivo' : error.message));
    process.exitCode = 1;
  });
}
