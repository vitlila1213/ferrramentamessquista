// Arquivo "Painel Mesquita v1": exportação completa por período para o painel de métricas.
// Recebe o que GET /api/reports/painel devolve e monta as linhas e o CSV.
// Sem dependência do navegador: também é usado pelo teste do servidor.
import { csvNumber, makeCSV } from './csv.js';

export const PAINEL_HEAD = [
  'tipo', 'id', 'data', 'hora', 'unidade', 'colaborador', 'cliente', 'cliente_id', 'telefone', 'itens',
  'valor_servicos', 'valor_produtos', 'valor_total', 'desconto', 'comissao', 'forma_pagamento', 'status', 'motivo', 'plano', 'observacao',
];

const CUT_STATUS = { done: 'Concluído', missed: 'Faltou', scheduled: 'Agendado' };
const SUB_STATUS = { active: 'Ativa', paused: 'Pausada', canceled: 'Cancelada' };
const BILLING = { monthly: 'Mensal', package: 'Pacote' };

/** AAAA-MM-DD -> dd/mm/aaaa */
export const brDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const money2 = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Uma linha por objeto, com as chaves de PAINEL_HEAD (valores numéricos ainda como número). */
export function painelRows(data) {
  const cuts = (data.cuts || []).map((c) => {
    const extras = money2(c.extrasTotal);
    const products = money2(c.productsTotal);
    const itens = [
      c.serviceName,
      ...(c.extras || []).map((x) => x.name),
      ...(c.products || []).map((p) => `${p.name} x${p.qty}`),
    ].filter(Boolean).join(', ');
    return {
      tipo: 'atendimento', id: c.id, data: c.date, hora: c.time, unidade: '', colaborador: c.barberName || '',
      cliente: c.guestName ? `${c.guestName} (convidado de ${c.clientName})` : c.clientName,
      cliente_id: c.clientId, telefone: c.clientPhone || '', itens,
      valor_servicos: extras, valor_produtos: products, valor_total: money2(extras + products), desconto: 0,
      comissao: c.status === 'done' ? money2(c.commission) : 0,
      forma_pagamento: '', status: CUT_STATUS[c.status] || c.status, motivo: '', plano: c.planName || '', observacao: c.notes || '',
    };
  });
  const payments = (data.payments || []).map((p) => ({
    tipo: 'pagamento', id: p.id, data: p.refDate, hora: '', unidade: '', colaborador: p.barberName || '',
    cliente: p.clientName, cliente_id: p.clientId, telefone: p.clientPhone || '',
    itens: `Mensalidade ${p.month}${Number(p.packageNo) > 0 ? ` (pacote ${p.packageNo})` : ''}`,
    valor_servicos: money2(p.amount), valor_produtos: 0, valor_total: money2(p.amount), desconto: 0, comissao: 0,
    forma_pagamento: p.method || '', status: p.status === 'paid' ? 'Pago' : 'Pendente', motivo: '', plano: p.planName || '',
    observacao: p.dueDate ? `vence ${brDate(p.dueDate)}` : '',
  }));
  const subscriptions = (data.subscriptions || []).map((s) => ({
    tipo: 'assinatura', id: s.id, data: s.startDate, hora: s.time || '', unidade: '', colaborador: s.barberName || '',
    cliente: s.clientName, cliente_id: s.clientId, telefone: s.clientPhone || '',
    itens: BILLING[s.billingMode] || s.billingMode,
    valor_servicos: money2(s.price), valor_produtos: 0, valor_total: money2(s.price), desconto: 0, comissao: 0,
    forma_pagamento: '', status: SUB_STATUS[s.status] || s.status, motivo: s.endDate ? `encerra ${brDate(s.endDate)}` : '',
    plano: s.planName || '', observacao: '',
  }));
  return [...cuts, ...payments, ...subscriptions];
}

const NUMERIC = new Set(['valor_servicos', 'valor_produtos', 'valor_total', 'desconto', 'comissao']);

/** CSV completo: BOM, linha marcador, cabeçalho e as linhas. */
export function painelCSV(data, generatedAt = new Date().toISOString()) {
  const rows = painelRows(data).map((r) =>
    PAINEL_HEAD.map((k) => (NUMERIC.has(k) ? csvNumber(r[k]) : k === 'data' ? brDate(r[k]) : r[k]))
  );
  const body = makeCSV(PAINEL_HEAD, rows).replace(/^﻿/, ''); // makeCSV já põe o BOM: ele vai antes do marcador, uma vez só
  const marker = `#PAINEL-MESQUITA;v1;fonte=combo;inicio=${data.from};fim=${data.to};gerado=${generatedAt}`;
  return `﻿${marker}\r\n${body}`;
}

export const painelFilename = (from, to) => `painel-mesquita_combo_${from}_a_${to}.csv`;
