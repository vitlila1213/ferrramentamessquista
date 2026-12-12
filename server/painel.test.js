// Teste da exportação "Painel Mesquita v1".   npm test
// Roda no banco do .env (pode ser o de demonstração de `npm run db:setup`) SEM deixar rastro:
// tudo acontece numa única transação (pool de 1 conexão) que é desfeita no fim, e uma limpeza
// final apaga qualquer sobra com o nome de teste, por segurança.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_POOL_MAX = '1'; // uma conexão só: todas as consultas caem na mesma transação

const { q, one, rawQuery, closeDb } = await import('./db.js');
const L = await import('./logic.js');
const { painelRows, painelCSV, PAINEL_HEAD } = await import('../src/painel.js');

const MARK = 'ZZTESTE-PAINEL';
const M = L.shiftMonth(L.currentMonth(), -1); // mês passado: todas as datas já passaram
const D = (n) => `${M}-${L.pad(n)}`;
const ids = {};
let data;
let rows;
let pid;

async function cleanup() {
  await q(`delete from users where name like $1`, [`${MARK}%`]);
  await q(`delete from plans where name like $1`, [`${MARK}%`]);
  await q(`delete from services where name like $1`, [`${MARK}%`]);
  await q(`delete from products where name like $1`, [`${MARK}%`]);
}

before(async () => {
  await rawQuery('begin');
  pid = (await one('select pg_backend_pid() as pid')).pid;
  const ins = (sql, p) => one(`${sql} returning id`, p).then((r) => r.id);

  ids.plan = await ins(`insert into plans (name, price) values ($1, 100)`, [`${MARK} Plano`]);
  ids.corte = await ins(`insert into services (name, price, price_collaborator) values ($1, 50, 40)`, [`${MARK} Corte`]);
  ids.barba = await ins(`insert into services (name, price, price_collaborator) values ($1, 20, 15)`, [`${MARK} Barba`]);
  ids.cerveja = await ins(`insert into products (name, price, stock) values ($1, 8, 10)`, [`${MARK} Cerveja`]);
  ids.barber = await ins(
    `insert into users (name, role, password_hash, commission_percent) values ($1, 'collaborator', 'x', 40)`, [`${MARK} Barbeiro`]);
  const client = (n) => ins(`insert into users (name, phone, role, password_hash) values ($1, $2, 'client', 'x')`, [`${MARK} ${n}`, `1199999000${n.length}`]);
  ids.a = await client('Ana');
  ids.b = await client('Bruno');
  ids.c = await client('Carla');

  const sub = (clientId, extra) => ins(
    `insert into subscriptions (client_id, plan_id, price, weekday, time, barber_id, default_service_id, start_date, end_date, status, billing_mode, cuts_per_cycle, due_day)
     values ($1, $2, 100, $3, '10:00', $4, $5, $6, $7, $8, $9, $10, 1)`,
    [clientId, ids.plan, L.weekday(extra.start), ids.barber, ids.corte, extra.start, extra.end || null, extra.status || 'active', extra.mode || 'monthly', extra.cuts || null]
  );
  ids.subA = await sub(ids.a, { start: D(2) });
  ids.subB = await sub(ids.b, { start: D(3), mode: 'package', cuts: 4 });
  ids.subC = await sub(ids.c, { start: `${L.shiftMonth(M, -1)}-05`, end: D(10), status: 'canceled' });

  const cut = (date, status, extra = {}) => ins(
    `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id, status, notes, guest_name, guest_relation, completed_at)
     values ($1, $2, $3, '10:00', $4, $5, $6, $7, $8, $9, $10, case when $7 = 'done' then now() end)`,
    [ids.a, ids.subA, date, L.weekKey(date), ids.corte, ids.barber, status, extra.notes || '', extra.guest || null, extra.guest ? 'irmão' : null]
  );
  ids.done = await cut(D(2), 'done', { notes: 'obs teste' });
  ids.missed = await cut(D(9), 'missed');
  ids.guest = await cut(D(9), 'done', { guest: 'Pedro' });
  // corte feito: + barba (adicional) e 2 cervejas
  await q(`insert into appointment_extras (appointment_id, service_id, name, price, price_collaborator) values ($1, $2, $3, 20, 15)`,
    [ids.done, ids.barba, `${MARK} Barba`]);
  await q(`insert into appointment_products (appointment_id, product_id, name, qty, price) values ($1, $2, $3, 2, 8)`,
    [ids.done, ids.cerveja, `${MARK} Cerveja`]);

  ids.paid = await ins(
    `insert into payments (client_id, subscription_id, month, amount, status, paid_at, method)
     values ($1, $2, $3, 100, 'paid', ($4::timestamp at time zone 'America/Sao_Paulo'), 'pix')`,
    [ids.a, ids.subA, M, `${D(5)} 21:30`] // 21h30 em Brasília = já é o dia seguinte em UTC
  );
  // mensalidade do mês anterior paga com atraso, neste mês
  ids.late = await ins(
    `insert into payments (client_id, subscription_id, month, amount, status, paid_at, method)
     values ($1, $2, $3, 100, 'paid', ($4::timestamp at time zone 'America/Sao_Paulo'), 'dinheiro')`,
    [ids.a, ids.subA, L.shiftMonth(M, -1), `${D(8)} 10:00`]
  );
  ids.pending = await ins(
    `insert into payments (client_id, subscription_id, month, amount, status, package_no, due_date) values ($1, $2, $3, 100, 'pending', 1, $4)`,
    [ids.b, ids.subB, M, D(3)]
  );

  data = await L.painelExport(D(1), L.monthLast(M));
  rows = painelRows(data);
});

after(async () => {
  try {
    const same = (await one('select pg_backend_pid() as pid')).pid === pid;
    await rawQuery('rollback');
    if (!same) console.warn('A conexão mudou durante o teste: limpando os dados de teste.');
  } finally {
    await cleanup(); // segurança: nada com o nome de teste fica no banco
    await closeDb();
  }
});

const row = (id) => rows.find((r) => r.id === id);

test('corte feito com adicional e produtos: valores e comissão iguais ao relatório da equipe', async () => {
  const r = row(ids.done);
  assert.equal(r.tipo, 'atendimento');
  assert.equal(r.status, 'Concluído');
  assert.equal(r.itens, `${MARK} Corte, ${MARK} Barba, ${MARK} Cerveja x2`);
  assert.equal(r.valor_servicos, 20);
  assert.equal(r.valor_produtos, 16);
  assert.equal(r.valor_total, 36);
  assert.equal(r.desconto, 0);
  assert.equal(r.comissao, 22); // (40 do corte pelo colaborador + 15 da barba) x 40%
  assert.equal(r.plano, `${MARK} Plano`);
  assert.equal(r.observacao, 'obs teste');
  assert.equal(r.colaborador, `${MARK} Barbeiro`);

  const team = await L.teamReport(M, ids.barber);
  const t = team.cuts.find((c) => c.id === ids.done);
  assert.equal(r.comissao, t.commission);
  assert.equal(r.valor_servicos, Number(t.extrasTotal));
  assert.equal(r.valor_produtos, Number(t.productsTotal));
  const person = team.people.find((p) => p.id === ids.barber);
  const exported = rows.filter((x) => x.tipo === 'atendimento' && x.colaborador === `${MARK} Barbeiro`);
  assert.equal(Math.round(exported.reduce((s, x) => s + x.comissao, 0) * 100) / 100, person.commission);
});

test('falta: status Faltou e sem comissão', () => {
  const r = row(ids.missed);
  assert.equal(r.status, 'Faltou');
  assert.equal(r.comissao, 0);
  assert.equal(r.valor_total, 0);
});

test('corte de convidado: nome do convidado e do cliente', async () => {
  const r = row(ids.guest);
  assert.equal(r.cliente, `Pedro (convidado de ${MARK} Ana)`);
  assert.equal(r.cliente_id, ids.a);
  assert.equal(r.status, 'Concluído');
  const t = (await L.teamReport(M, ids.barber)).cuts.find((c) => c.id === ids.guest);
  assert.equal(r.comissao, 16);
  assert.equal(r.comissao, t.commission);
});

test('pagamento pago: data do pagamento no horário de Brasília', () => {
  const r = row(ids.paid);
  assert.equal(r.tipo, 'pagamento');
  assert.equal(r.data, D(5));
  assert.equal(r.status, 'Pago');
  assert.equal(r.valor_servicos, 100);
  assert.equal(r.valor_total, 100);
  assert.equal(r.forma_pagamento, 'pix');
  assert.equal(r.itens, `Mensalidade ${M}`);
  assert.equal(r.observacao, `vence 01/${M.slice(5, 7)}/${M.slice(0, 4)}`);
});

test('pagamento pendente de pacote: data de vencimento', () => {
  const r = row(ids.pending);
  assert.equal(r.status, 'Pendente');
  assert.equal(r.data, D(3));
  assert.equal(r.itens, `Mensalidade ${M} (pacote 1)`);
  assert.equal(r.observacao, `vence 03/${M.slice(5, 7)}/${M.slice(0, 4)}`);
});

test('assinaturas: todas saem, inclusive a cancelada', () => {
  const c = row(ids.subC);
  assert.equal(c.tipo, 'assinatura');
  assert.equal(c.status, 'Cancelada');
  assert.equal(c.motivo, `encerra 10/${M.slice(5, 7)}/${M.slice(0, 4)}`);
  assert.equal(row(ids.subB).itens, 'Pacote');
  assert.equal(row(ids.subA).itens, 'Mensal');
  assert.equal(row(ids.subA).status, 'Ativa');
});

test('arquivo: BOM uma vez, marcador e cabeçalho na ordem', () => {
  const csv = painelCSV(data, '2026-01-01T00:00:00.000Z');
  assert.ok(csv.startsWith(`﻿#PAINEL-MESQUITA;v1;fonte=combo;inicio=${D(1)};fim=${L.monthLast(M)};gerado=2026-01-01T00:00:00.000Z\r\n`));
  assert.equal(csv.split('﻿').length, 2);
  const head = csv.split('\r\n')[1].replace(/"/g, '');
  assert.equal(head, PAINEL_HEAD.join(';'));
  assert.equal(head, 'tipo;id;data;hora;unidade;colaborador;cliente;cliente_id;telefone;itens;valor_servicos;valor_produtos;valor_total;desconto;comissao;forma_pagamento;status;motivo;plano;observacao');
  assert.ok(csv.includes('"36,00"'));
  assert.ok(csv.includes(`"${L.pad(5)}/${M.slice(5, 7)}/${M.slice(0, 4)}"`));
});

// Regra escolhida: pagamento entra no dia em que o dinheiro entrou (caixa).
// O "Recebido" do painel conta pelo mês da cobrança, então os dois só diferem
// pelos pagamentos atrasados ou adiantados — e essa diferença tem que fechar certinho.
test('pagamento atrasado aparece no mês em que foi pago', () => {
  const r = row(ids.late);
  assert.equal(r.status, 'Pago');
  assert.equal(r.data, D(8));
  assert.equal(r.itens, `Mensalidade ${L.shiftMonth(M, -1)}`);
});

test('soma dos Pago do mês = tudo que foi pago no mês (dia do pagamento)', async () => {
  const paidInMonth = rows
    .filter((r) => r.tipo === 'pagamento' && r.status === 'Pago' && r.data.startsWith(M))
    .reduce((s, r) => s + r.valor_total, 0);
  const cash = await one(
    `select coalesce(sum(amount), 0) as total from payments
      where status = 'paid' and to_char(paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM') = $1`, [M]);
  assert.equal(Math.round(paidInMonth * 100) / 100, cash.total);
});

test('"Recebido" do painel = pagos no mês − de outros meses + os do mês pagos em outro mês', async () => {
  const dash = await L.dashboard(M);
  const paidInMonth = rows
    .filter((r) => r.tipo === 'pagamento' && r.status === 'Pago' && r.data.startsWith(M))
    .reduce((s, r) => s + r.valor_total, 0);
  // o "Recebido" só conta clientes com assinatura no mês (não pausada), como no relatório mensal
  const clients = `client_id in (select client_id from subscriptions where status <> 'paused'
                     and start_date <= $2::date and (end_date is null or end_date >= $1::date))`;
  const [{ total: otherMonths }] = await q(
    `select coalesce(sum(amount), 0) as total from payments
      where status = 'paid' and month <> $1 and to_char(paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM') = $1`,
    [M]);
  const [{ total: paidElsewhere }] = await q(
    `select coalesce(sum(amount), 0) as total from payments
      where status = 'paid' and month = $3 and ${clients}
        and to_char(paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM') <> $3`,
    [D(1), L.monthLast(M), M]);
  const [{ total: paidInMonthOtherClients }] = await q(
    `select coalesce(sum(amount), 0) as total from payments
      where status = 'paid' and month = $3 and not (${clients})
        and to_char(paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM') = $3`,
    [D(1), L.monthLast(M), M]);
  const expected = paidInMonth - otherMonths + paidElsewhere - paidInMonthOtherClients;
  assert.equal(Math.round(expected * 100) / 100, dash.totals.paid);
});
