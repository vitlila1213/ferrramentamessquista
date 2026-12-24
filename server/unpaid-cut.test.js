// Teste de "Lançar corte (paga depois)": pacote acabou e o cliente cortou antes de renovar.   npm test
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
const launch = (sub, date) => L.launchUnpaidCut(sub.id, { date, time: '17:30', serviceId: null, barberId: null }, null);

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
  await assert.rejects(launch(sub, t), /ainda tem corte na agenda/);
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
  await assert.rejects(launch(sub, ago(1)), /já tem corte nessa semana/);
  await q(`update subscriptions set billing_mode = 'monthly', cuts_per_cycle = null where id = $1`, [sub.id]);
  await assert.rejects(launch(sub, t), /pacote ativo/);
});

test('nada foi gravado: tudo ainda está na mesma transação', async () => {
  assert.equal((await one('select now()::text as at')).at, started);
});
