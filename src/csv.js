// Exportação CSV (separador ";" e BOM, para abrir direto no Excel em português)
export const csvNumber = (v) => (v == null || v === '' ? '' : Number(v).toFixed(2).replace('.', ','));

export function makeCSV(head, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
}

export function downloadCSV(content, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
