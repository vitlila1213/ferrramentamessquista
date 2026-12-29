// Teste de "Lançar corte já feito": pagamento lançado depois do corte, ou pacote acabado (paga depois).   npm test
// Roda no banco do .env SEM deixar rastro: tudo numa transação (pool de 1 conexão) desfeita no fim,
// e uma limpeza final apaga qualquer sobra com o nome de teste.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_POOL_MAX = '1'; // uma conexão só: todas as consultas caem na mesma transação

const { q, one, rawQuery, closeDb } = await import('./db.js');
const L = await import('./logic.js');

const MARK = 'ZZTESTE-PAGADEPOIS';
const t = L.today();
const ago = (weeks) => L.addDays(t, -7 * weeks);
let plan;
let started;
let product;
let seq = 0;

async function cleanup() {
  await q('delete from users where name like $1', [`${MARK}%`]);
  await q('delete from plans where name like $1', [`${MARK}%`]);
  await q('delete from products where name like $1', [`${MARK}%`]);
}

/** Cliente com pacote de 4 cortes pago; o último corte foi há `lastWeeks` semanas. */
async function newClient(lastWeeks = 1) {
  const client = await one(`insert into users (name, role, password_hash) values ($1, 'client', 'x') returning id`, [`${MARK} ${++seq}`]);
  const start = ago(lastWeeks + 3);
  const sub = await one(
    `insert into subscriptions (client_id, plan_id, price, weekday, time, start_date, billing_mode, cuts_per_cycle, due_day)
     values ($1, $2, 200, $3, '17:30', $4, 'package', 4, 1) returning *`,
    [client.id, plan, L.weekday(t), start]
  );
  await q(`insert into payments (client_id, subscription_id, month, amount, status, paid_at, package_no, due_date) values ($1, $2, $3, 200, 'paid', now(), 1, $4)`,
    [client.id, sub.id, start.slice(0, 7), start]);
  await L.ensureAppointments(t, t, null, sub.id);
  await q(`update appointments set status = 'done' where subscription_id = $1 and date < $2::date`, [sub.id, t]);
  return sub;
}
const cuts = (sub) => q('select id, date, status, subscription_id, guest_name from appointments where subscription_id = $1 order by date', [sub.id]);
const pays = (sub) => q('select id, package_no, status, amount, month, due_date from payments where subscription_id = $1 order by package_no', [sub.id]);
const launch = (sub, date) => L.launchCut(sub.id, { date, time: '17:30', serviceId: null, barberId: null }, null);

before(async () => {
  await rawQuery('begin');
  started = (await one('select now()::text as at')).at; // now() não muda dentro da mesma transação
  plan = (await one('insert into plans (name, price) values ($1, 200) returning id', [`${MARK} Plano`])).id;
  product = (await one('insert into products (name, price, stock) values ($1, 8, 10) returning id', [`${MARK} Cerveja`])).id;
});
after(async () => {
  try { await rawQuery('rollback'); } finally { await cleanup(); await closeDb(); }
});

test('corta hoje e paga no próximo: corte fica, cobrança pendente, e o pagamento libera os outros 3', async () => {
  const sub = await newClient();
  const r = await launch(sub, t);
  assert.equal(r.packageNo, 2);
  await L.ensureAppointments(t, L.addDays(t, 30), null, sub.id);
  assert.deepEqual((await cuts(sub)).map((c) => [c.date, c.status]), [ago(4), ago(3), ago(2), ago(1), t].map((d) => [d, 'done']));
  const pay = (await pays(sub))[1];
  assert.equal((await pays(sub)).length, 2);
  assert.deepEqual([pay.packageNo, pay.status, pay.amount, pay.month, pay.dueDate], [2, 'pending', 200, t.slice(0, 7), t]);
  const due = await L.nextDueFor(sub);
  assert.deepEqual([due.packageNo, due.paymentId, due.amount], [2, pay.id, 200]);

  const paid = await L.payPackagesAhead(sub, 1, 'pix', null);
  assert.deepEqual(paid.packages, [2]);
  assert.deepEqual((await pays(sub)).map((p) => p.status), ['paid', 'paid']);
  assert.deepEqual((await cuts(sub)).filter((c) => c.status === 'scheduled').map((c) => c.date), [ago(-1), ago(-2), ago(-3)]);
  await assert.rejects(launch(sub, t), /já tem corte lançado nessa semana/);
});

test('data que já passou, e um segundo corte sem pagar entra no mesmo pacote', async () => {
  const sub = await newClient(2);
  await launch(sub, ago(1));
  await launch(sub, t);
  assert.equal((await cuts(sub)).length, 6);
  const list = await pays(sub);
  assert.deepEqual(list.map((p) => [p.packageNo, p.status]), [[1, 'paid'], [2, 'pending']]);
  assert.equal(list[1].dueDate, ago(1));
});

test('desfazer tira o corte, devolve o estoque e apaga a cobrança pendente', async () => {
  const sub = await newClient();
  const { id } = await launch(sub, t);
  await q(`insert into appointment_products (appointment_id, product_id, name, qty, price) values ($1, $2, 'Cerveja', 2, 8)`, [id, product]);
  await q('update products set stock = 8 where id = $1', [product]);
  const all = await cuts(sub);
  assert.equal(await L.undoUnpaidCut(all[3], null), false, 'corte do pacote pago reabre normalmente');
  assert.equal(await L.undoUnpaidCut(all[4], null), true);
  assert.equal((await cuts(sub)).length, 4);
  assert.deepEqual((await pays(sub)).map((p) => p.packageNo), [1]);
  assert.equal((await one('select stock from products where id = $1', [product])).stock, 10);
});

test('recusa: data futura, semana que já tem corte e quem paga por mês', async () => {
  const sub = await newClient();
  await assert.rejects(launch(sub, L.addDays(t, 1)), /hoje ou de um dia que já passou/);
  await assert.rejects(launch(sub, ago(1)), /já tem corte lançado nessa semana/);
  await assert.rejects(launch(sub, ago(9)), /antes do início/);
  await q(`update subscriptions set status = 'paused' where id = $1`, [sub.id]);
  await assert.rejects(launch(sub, t), /não está ativa/);
});

test('caso Guilherme: pagou e cortou na semana passada, mas o pagamento só foi lançado agora', async () => {
  const sub = await newClient(2); // último corte há 2 semanas
  await L.payPackagesAhead(sub, 1, 'pix', null);
  const free = (await cuts(sub)).filter((c) => c.status === 'scheduled').map((c) => c.date);
  assert.deepEqual(free, [t, ago(-1), ago(-2), ago(-3)], 'o pacote novo começava só no próximo dia fixo');
  assert.equal((await launch(sub, ago(1))).unpaid, false); // 1º uso, na semana que estava bloqueada
  assert.equal((await launch(sub, t)).unpaid, false); // 2º uso, hoje
  const list = (await cuts(sub)).slice(4);
  assert.deepEqual(list.map((c) => [c.date, c.status]), [[ago(1), 'done'], [t, 'done'], [ago(-1), 'scheduled'], [ago(-2), 'scheduled']]);
  await L.ensureAppointments(t, L.addDays(t, 40), null, sub.id);
  assert.equal((await cuts(sub)).length, 8, 'continua com 2 pacotes de 4');
  assert.deepEqual((await pays(sub)).map((p) => [p.packageNo, p.status]), [[1, 'paid'], [2, 'paid']]);
});

test('caso Messias: renovou e cortou hoje, com o corte da semana marcado para outro dia', async () => {
  const sub = await newClient();
  await L.payPackagesAhead(sub, 1, 'pix', null);
  const first = (await cuts(sub))[4];
  const other = [0, 1, 2, 3, 4, 5, 6].map((n) => L.addDays(L.weekKey(t), n)).find((d) => d !== t);
  await q('update appointments set date = $2 where id = $1', [first.id, other]);
  assert.equal((await launch(sub, t)).id, first.id, 'usa o corte que já era desta semana');
  assert.deepEqual((await cuts(sub)).slice(4).map((c) => [c.date, c.status]), [[t, 'done'], [ago(-1), 'scheduled'], [ago(-2), 'scheduled'], [ago(-3), 'scheduled']]);
});

test('data do pagamento: dia escolhido, hoje por padrão, e correção depois', async () => {
  const paidDay = async (sub, no) => (await one(
    `select to_char(paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as d, status, method from payments where subscription_id = $1 and package_no = $2`, [sub.id, no]));
  const sub = await newClient();
  await L.payPackagesAhead(sub, 1, 'pix', null, ago(1)); // cobrança nova, paga na semana passada
  assert.deepEqual(await paidDay(sub, 2), { d: ago(1), status: 'paid', method: 'pix' });
  await L.payPackagesAhead(sub, 1, 'pix', null); // sem data = hoje
  assert.equal((await paidDay(sub, 3)).d, t);

  const other = await newClient();
  await launch(other, t); // cobrança pendente que já existia
  await L.payPackagesAhead(other, 1, 'dinheiro', null, ago(2));
  assert.deepEqual(await paidDay(other, 2), { d: ago(2), status: 'paid', method: 'dinheiro' });
  const { id } = (await pays(other))[1];
  await L.updatePayment(id, { paidOn: ago(3) }, null); // só corrige a data
  assert.deepEqual(await paidDay(other, 2), { d: ago(3), status: 'paid', method: 'dinheiro' });
  await L.updatePayment(id, { status: 'pending' }, null);
  assert.deepEqual(await paidDay(other, 2), { d: null, status: 'pending', method: null });
  await L.updatePayment(id, { paidOn: ago(1) }, null); // pendente não ganha data
  assert.equal((await paidDay(other, 2)).d, null);
  await L.updatePayment(id, { status: 'paid', paidOn: ago(1) }, null);
  assert.deepEqual(await paidDay(other, 2), { d: ago(1), status: 'paid', method: 'pix' });
});

test('mensal: avisou que não vinha, mas veio', async () => {
  const sub = await newClient();
  await q(`update subscriptions set billing_mode = 'monthly', cuts_per_cycle = null where id = $1`, [sub.id]);
  await L.ensureAppointments(t, t, null, sub.id);
  const cut = (await cuts(sub)).find((c) => c.date === t);
  await q(`update appointments set status = 'transferred' where id = $1`, [cut.id]);
  assert.equal((await launch(sub, t)).id, cut.id);
  await assert.rejects(launch(sub, t), /já tem corte lançado nessa semana/);
});

test('nada foi gravado: tudo ainda está na mesma transação', async () => {
  assert.equal((await one('select now()::text as at')).at, started);
});
