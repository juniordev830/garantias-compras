import { daysUntilWarrantyExpires } from './warranty.js';
import { validateReceipt } from './receipt.js';

const MAX_ITEMS = 5000;
const MAX_PRICE_CENTS = 1_000_000_000_00;

export function parseCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RangeError('data deve estar no formato AAAA-MM-DD');
  }
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError('data de calendário inexistente');
  }
  return date;
}

export function parsePurchaseId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!/^[a-zA-Z0-9_-]{1,50}$/.test(id)) {
    throw new RangeError('id deve conter 1 a 50 caracteres alfanuméricos, _ ou -');
  }
  return id;
}

export function validatePurchase(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('compra deve ser um objeto');
  }

  if (['id', 'product', 'seller'].some((field) => typeof input[field] !== 'string') ||
      (input.receiptNote !== undefined && typeof input.receiptNote !== 'string')) {
    throw new RangeError('identificador, produto, vendedor e anotação devem ser texto');
  }
  const id = parsePurchaseId(input.id);
  const product = input.product.trim();
  const seller = input.seller.trim();
  const purchaseDate = input.purchaseDate;
  const warrantyDays = input.warrantyDays;
  const priceCents = input.priceCents;
  const receiptNote = (input.receiptNote ?? '').trim();

  if (!product || product.length > 120) {
    throw new RangeError('produto deve conter 1 a 120 caracteres');
  }
  if (!seller || seller.length > 120) {
    throw new RangeError('vendedor deve conter 1 a 120 caracteres');
  }
  parseCalendarDate(purchaseDate);
  if (!Number.isInteger(warrantyDays) || warrantyDays < 0 || warrantyDays > 3650) {
    throw new RangeError('garantia deve ter de 0 a 3650 dias');
  }
  if (!Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > MAX_PRICE_CENTS) {
    throw new RangeError('preço deve ser em centavos, sem valores negativos');
  }
  if (receiptNote.length > 250 || /[\u0000-\u001F]/.test(receiptNote)) {
    throw new RangeError('nota de comprovante inválida');
  }
  return Object.freeze({
    id, product, seller, purchaseDate, warrantyDays, priceCents, receiptNote,
    ...(input.receiptAttachment === undefined ? {} : { receiptAttachment: validateReceipt(input.receiptAttachment) }),
  });
}

export function validateCatalog(entries) {
  if (!Array.isArray(entries) || entries.length > MAX_ITEMS) {
    throw new RangeError('catálogo deve ser uma lista com até 5000 itens');
  }
  const seen = new Set();
  // Validate every position, including missing elements in arrays built by callers.
  return Array.from(entries, (entry) => {
    const item = validatePurchase(entry);
    if (seen.has(item.id)) throw new RangeError('catálogo contém identificador duplicado');
    seen.add(item.id);
    return item;
  });
}

// Enforce the four-digit output contract when establishing a new warranty.
function requireSupportedExpiration(item) {
  const purchased = parseCalendarDate(item.purchaseDate);
  const { expiresAt } = daysUntilWarrantyExpires(purchased, item.warrantyDays, purchased);
  if (expiresAt.getUTCFullYear() > 9999) {
    throw new RangeError('vencimento da garantia não pode ultrapassar 9999-12-31');
  }
}

export function addPurchase(entries, input) {
  const catalog = validateCatalog(entries);
  if (catalog.length >= MAX_ITEMS) throw new RangeError('limite de compras atingido');
  const item = validatePurchase(input);
  requireSupportedExpiration(item);
  if (catalog.some((entry) => entry.id === item.id)) {
    throw new RangeError('compra já cadastrada');
  }
  return [...catalog, item];
}

export function updatePurchase(entries, id, changes) {
  const catalog = validateCatalog(entries);
  const index = catalog.findIndex((item) => item.id === id);
  if (index < 0) throw new RangeError('compra não encontrada');
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new TypeError('alterações devem ser um objeto');
  }
  if ('id' in changes && changes.id !== id) {
    throw new RangeError('id não pode ser modificado');
  }
  const original = catalog[index];
  const item = validatePurchase({ ...original, ...changes });
  if (item.purchaseDate !== original.purchaseDate || item.warrantyDays !== original.warrantyDays) {
    requireSupportedExpiration(item);
  }
  return catalog.map((entry, position) => position === index ? item : entry);
}

export function removePurchase(entries, id) {
  const catalog = validateCatalog(entries);
  if (!catalog.some((entry) => entry.id === id)) {
    throw new RangeError('compra não encontrada');
  }
  return catalog.filter((entry) => entry.id !== id);
}

function referenceDay(today) {
  if (!(today instanceof Date) || !Number.isFinite(today.getTime())) {
    throw new RangeError('data de referência inválida');
  }
  // Normalize dates to UTC calendar days to avoid timezone/DST surprises.
  const currentDay = new Date(today.getTime());
  currentDay.setUTCHours(0, 0, 0, 0);
  return currentDay;
}

function describeWarranty(validated, currentDay) {
  const { expiresAt, remainingDays } = daysUntilWarrantyExpires(
    parseCalendarDate(validated.purchaseDate), validated.warrantyDays, currentDay,
  );
  const { receiptAttachment, ...report } = validated;
  return {
    ...report,
    expiresAt: expiresAt.toISOString().split('T', 1)[0],
    remainingDays,
    status: remainingDays < 0 ? 'expired' : remainingDays <= 30 ? 'expiring' : 'valid',
  };
}

export function getWarranty(item, today = new Date()) {
  return describeWarranty(validatePurchase(item), referenceDay(today));
}

export const WARRANTY_STATUSES = Object.freeze(['all', 'expired', 'expiring', 'valid']);

function searchText(value) {
  return value.normalize('NFC').toLocaleLowerCase('pt-BR');
}

function selectWarranties(entries, options = {}, includeReceiptPresence = false) {
  const { today = new Date(), status = 'all', query = '', withinDays = 30, onlyPurchased = false, expiresBetween } = options;
  if (!WARRANTY_STATUSES.includes(status)) {
    throw new RangeError('filtro de status inválido');
  }
  if (typeof query !== 'string' || query.length > 120) {
    throw new RangeError('consulta de busca inválida');
  }
  if (!Number.isInteger(withinDays) || withinDays < 0 || withinDays > 3650) {
    throw new RangeError('janela de vencimento inválida');
  }
  const search = searchText(query.trim());
  const currentDay = referenceDay(today);
  let expiryBounds;
  if (expiresBetween !== undefined) {
    if (!Array.isArray(expiresBetween) || expiresBetween.length !== 2) {
      throw new RangeError('intervalo de vencimento exige duas datas');
    }
    const start = parseCalendarDate(expiresBetween[0]);
    const end = parseCalendarDate(expiresBetween[1]);
    if (start > end) throw new RangeError('intervalo de vencimento invertido');
    const dayMilliseconds = 86_400_000;
    expiryBounds = [(start - currentDay) / dayMilliseconds, (end - currentDay) / dayMilliseconds];
  }
  const catalog = validateCatalog(entries);
  return catalog
    .filter((item) => !onlyPurchased || parseCalendarDate(item.purchaseDate) <= currentDay)
    .map((item) => {
      const result = describeWarranty(item, currentDay);
      return {
        ...result,
        ...(includeReceiptPresence ? { hasReceipt: item.receiptAttachment !== undefined } : {}),
        status: result.remainingDays < 0
          ? 'expired'
          : result.remainingDays <= withinDays ? 'expiring' : 'valid',
      };
    })
    .filter((item) => !expiryBounds ||
      (item.remainingDays >= expiryBounds[0] && item.remainingDays <= expiryBounds[1]))
    .filter((item) => status === 'all' || item.status === status)
    .filter((item) => !search || [item.product, item.seller, item.id]
      .some((field) => searchText(field).includes(search)))
    .sort((a, b) => a.remainingDays - b.remainingDays || a.id.localeCompare(b.id));
}

export function listWarranties(entries, options = {}) {
  return selectWarranties(entries, options);
}

// Return counts only: the attachment itself is never part of the report.
export function summarizeReceiptCoverage(entries, options = {}) {
  const items = selectWarranties(entries, options, true);
  const byStatus = Object.fromEntries(['expired', 'expiring', 'valid'].map(
    (status) => [status, { attached: 0, missing: 0 }],
  ));
  let attached = 0;
  for (const item of items) {
    const key = item.hasReceipt ? 'attached' : 'missing';
    byStatus[item.status][key]++;
    if (item.hasReceipt) attached++;
  }
  return { total: items.length, attached, missing: items.length - attached, byStatus };
}

export function summarizeWarranties(entries, today = new Date(), { status, query, withinDays, onlyPurchased, expiresBetween } = {}) {
  const items = listWarranties(entries, { today, status, query, withinDays, onlyPurchased, expiresBetween });
  const count = (status) => items.filter((item) => item.status === status).length;
  return {
    total: items.length,
    active: items.length - count('expired'),
    expiring: count('expiring'),
    expired: count('expired'),
    totalPriceCents: items.reduce((sum, item) => sum + item.priceCents, 0),
    nextExpiration: items.find((item) => item.remainingDays >= 0)?.expiresAt ?? null,
  };
}
