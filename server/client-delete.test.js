// Teste de "Apagar cliente": some o cadastro, fica o histórico e o faturamento.   npm test
// Roda no banco do .env SEM deixar rastro: tudo numa transação (pool de 1 conexão) desfeita no fim,
// e uma limpeza final apaga qualquer sobra com o nome de teste.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_POOL_MAX = '1'; // uma conexão só: todas as consultas caem na mesma transação

const { q, one, rawQuery, closeDb } = await import('./db.js');
const L = await import('./logic.js');

const MARK = 'ZZTESTE-APAGAR';
const t = L.today();
const M = L.currentMonth();
const P = L.shiftMonth(M, -1); // mês passado
const ids = {};
let before_;
let result;

async function cleanup() {
  await q(`delete from users where name like $1`, [`${MARK}%`]);
  await q(`delete from plans where name like $1`, [`${MARK}%`]);
  await q(`delete from products where name like $1`, [`${MARK}%`]);
}

const sumPaid = async (month) => (await one(
  `select coalesce(sum(amount), 0) as total from payments where client_id = $1 and month = $2 and status = 'paid'`, [ids.client, month])).total;

before(async () => {
  await rawQuery('begin');
  const ins = (sql, p) => one(`${sql} returning id`, p).then((r) => r.id);
  ids.plan = await ins(`insert into plans (name, price) values ($1, 120)`, [`${MARK} Plano`]);
  ids.product = await ins(`insert into products (name, price, stock) values ($1, 8, 10)`, [`${MARK} Cerveja`]);
  ids.client = await ins(
    `insert into users (name, email, phone, role, password_hash) values ($1, 'zzteste-apagar@exemplo.com', '(11) 98888-7766', 'client', 'x')`, [`${MARK} Joao`]);
  const start = `${L.shiftMonth(M, -2)}-03`;
  ids.sub = await ins(
    `insert into subscriptions (client_id, plan_id, price, weekday, time, start_date, billing_mode, due_day)
     values ($1, $2, 120, $3, '10:00', $4, 'monthly', 3)`, [ids.client, ids.plan, L.weekday(t), start]);
  // histórico: cortes do passado (ensureAppointments cria) e um feito com produto
  await L.ensureAppointments(start, L.addDays(t, 21), null, ids.sub);
  await q(`update appointments set status = 'done', completed_at = now() where subscription_id = $1 and date < $2::date`, [ids.sub, t]);
  const future = await one(`select id from appointments where subscription_id = $1 and date > $2::date order by date limit 1`, [ids.sub, t]);
  await q(`insert into appointment_products (appointment_id, product_id, name, qty, price) values ($1, $2, 'Cerveja', 2, 8)`, [future.id, ids.product]);
  await q(`update products set stock = stock - 2 where id = $1`, [ids.product]);
  // pagamentos: mês passado pago, este mês pendente
  await L.ensurePayments([P, M]);
  await q(`update payments set status = 'paid', paid_at = now(), method = 'pix' where client_id = $1 and month = $2`, [ids.client, P]);
  await q(`insert into sessions (token, user_id) values ('zzteste-apagar-token', $1)`, [ids.client]);

  before_ = {
    pastDone: (await one(`select count(*)::int as n from appointments where client_id = $1 and status = 'done'`, [ids.client])).n,
    future: (await one(`select count(*)::int as n from appointments where client_id = $1 and status = 'scheduled' and date >= $2::date`, [ids.client, t])).n,
    paidP: await sumPaid(P),
    reportP: (await L.monthReport(P)).totals,
  };
  result = await L.deleteClient(ids.client, null);
});

after(async () => {
  try {
    await rawQuery('rollback');
  } finally {
    await cleanup();
    await closeDb();
  }
});

test('o cenário tem histórico e cortes futuros antes de apagar', () => {
  assert.ok(before_.pastDone > 0);
  assert.ok(before_.future > 0);
  assert.equal(before_.paidP, 120);
});

test('cortes feitos e pagamento recebido continuam', async () => {
  const done = (await one(`select count(*)::int as n from appointments where client_id = $1 and status = 'done'`, [ids.client])).n;
  assert.equal(done, before_.pastDone);
  assert.equal(await sumPaid(P), 120);
  const h = await L.clientHistory(ids.client);
  assert.equal(h.totals.done, before_.pastDone);
  assert.equal(h.totals.paid, 120);
});

test('relatório e "Recebido" do mês passado não mudam', async () => {
  await L.ensureMonth(P);
  const r = await L.monthReport(P);
  assert.equal(r.totals.paid, before_.reportP.paid);
  assert.equal(r.totals.done, before_.reportP.done);
  assert.ok(r.rows.some((x) => x.clientId === ids.client));
  assert.equal((await L.dashboard(P)).totals.paid, before_.reportP.paid);
});

test('cortes de hoje em diante saem e o estoque volta', async () => {
  assert.equal(result.futureCutsRemoved, before_.future);
  await L.ensureMonth(M);
  await L.ensureMonth(L.shiftMonth(M, 1));
  const n = (await one(`select count(*)::int as n from appointments where client_id = $1 and status = 'scheduled' and date >= $2::date`, [ids.client, t])).n;
  assert.equal(n, 0, 'nenhum corte novo pode ser criado para cadastro apagado');
  assert.equal((await one('select stock from products where id = $1', [ids.product])).stock, 10);
});

test('cobrança em aberto sai e não volta', async () => {
  assert.ok(result.pendingRemoved >= 1);
  await L.ensurePayments([P, M]);
  const pend = (await one(`select count(*)::int as n from payments where client_id = $1 and status = 'pending'`, [ids.client])).n;
  assert.equal(pend, 0);
  const due = await L.dueList(60);
  assert.ok(![...due.overdue, ...due.upcoming].some((d) => d.clientId === ids.client));
});

test('some da lista, não entra mais no app e libera e-mail e telefone', async () => {
  assert.ok(!(await L.listClients()).some((c) => c.id === ids.client));
  const u = await one('select active, email, phone, deleted_at from users where id = $1', [ids.client]);
  assert.equal(u.active, false);
  assert.equal(u.email, '');
  assert.equal(u.phone, '(11) 98888-7766'); // fica para o histórico
  assert.ok(u.deletedAt);
  assert.equal((await one(`select count(*)::int as n from sessions where user_id = $1`, [ids.client])).n, 0);
  const sub = await one('select status, end_date from subscriptions where id = $1', [ids.sub]);
  assert.equal(sub.status, 'canceled');
  assert.equal(sub.endDate, t);
  // a ficha continua abrindo, marcada como apagada
  const c = await L.getClient(ids.client);
  assert.ok(c.deletedAt);
  assert.equal(c.nextDue, null);
});

test('apagar de novo dá "não encontrado"', async () => {
  await assert.rejects(() => L.deleteClient(ids.client, null), /não encontrado/);
});
