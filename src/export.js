import { listWarranties } from './catalog.js';
import { neutralizeReportControls } from './report-text.js';

// CSV para consulta local. Nunca exportar arquivos reais para um repositório público.
const COLUMNS = [
  ['id', 'id'], ['produto', 'product'], ['vendedor', 'seller'],
  ['data_compra', 'purchaseDate'], ['garantia_dias', 'warrantyDays'],
  ['valor_centavos', 'priceCents'], ['vencimento', 'expiresAt'],
  ['dias_restantes', 'remainingDays'], ['status', 'status'],
];

function csvField(value) {
  if (typeof value === 'number') return String(value);
  if (/[\uD800-\uDFFF]/u.test(String(value))) {
    throw new RangeError('campo do CSV contém Unicode incompleto');
  }
  // Neutraliza controles de terminal e fórmulas sem alterar o catálogo original.
  const safe = neutralizeReportControls(String(value));
  const escaped = /^\s*[=+\-@]/u.test(safe) ? "'" + safe : safe;
  return '"' + escaped.replace(/"/g, '""') + '"';
}

/**
 * Exporta dados reais do catálogo como CSV com BOM UTF-8 e linhas CRLF.
 * Usa o mesmo filtro e ordenação de listWarranties; não grava arquivos.
 */
export function exportWarrantiesCsv(entries, options = {}) {
  const items = listWarranties(entries, options);
  const columns = COLUMNS.filter(([label]) =>
    !(options.omitSeller && label === 'vendedor') &&
    !(options.omitPrice && label === 'valor_centavos'));
  const rows = [
    columns.map(([label]) => label),
    ...items.map((entry) => columns.map(([, key]) => entry[key])),
  ];
  return '\uFEFF' + rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}
