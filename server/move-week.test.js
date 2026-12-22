// Teste de "Avisou que não vem": passar o corte para outra semana.   npm test
// Roda no banco do .env SEM deixar rastro: tudo numa transação (pool de 1 conexão) desfeita no fim,
// e uma limpeza final apaga qualquer sobra com o nome de teste.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_POOL_MAX = '1'; // uma conexão só: todas as consultas caem na mesma transação

const { q, one, rawQuery, closeDb } = await import('./db.js');
const L = await import('./logic.js');

const MARK = 'ZZTESTE-SEMANA';
const t = L.today();
const W = (n) => L.addDays(L.weekKey(t), n * 7); // segunda-feira daqui a n semanas
const wed = (n) => L.addDays(W(n), 2); // quarta-feira daqui a n semanas
const thu = (n) => L.addDays(W(n), 3);
let plan;
let seq = 0;

async function cleanup() {
  await q('delete from users where name like $1', [`${MARK}%`]);
  await q('delete from plans where name like $1', [`${MARK}%`]);
}

/** Cliente novo, corte toda quarta, começando na semana que vem. */
async function newClient(mode, cuts = null) {
  const client = await one(`insert into users (name, role, password_hash) values ($1, 'client', 'x') returning id`, [`${MARK} ${++seq}`]);
  const sub = await one(
    `insert into subscriptions (client_id, plan_id, price, weekday, time, start_date, billing_mode, cuts_per_cycle, due_day)
     values ($1, $2, 100, 3, '10:00', $3, $4, $5, 1) returning *`,
    [client.id, plan, wed(1), mode, cuts]
  );
  await L.ensureAppointments(wed(1), L.addDays(W(5), 6), null, sub.id);
  return sub;
}
const all = (sub) => q('select * from appointments where subscription_id = $1 and guest_name is null order by date', [sub.id]);
const dates = async (sub) => (await all(sub)).filter((a) => a.status !== 'transferred').map((a) => a.date);
const cut = async (sub, n) => (await all(sub)).find((a) => a.weekKey === W(n));
const move = (a, date, time = '10:00') => L.moveCutToWeek(a, date, time, null);

before(async () => {
  await rawQuery('begin');
  plan = (await one('insert into plans (name, price) values ($1, 100) returning id', [`${MARK} Plano`])).id;
});
after(async () => {
  try { await rawQuery('rollback'); } finally { await cleanup(); await closeDb(); }
});

test('pacote: corte vai para a semana seguinte, os próximos andam e nenhum se perde', async () => {
  const sub = await newClient('package', 4);
  assert.deepEqual(await dates(sub), [wed(1), wed(2), wed(3), wed(4)]);
  const a = await cut(sub, 1);
  assert.equal(await move(a, thu(2), '15:00'), a.id);
  const expected = [thu(2), wed(3), wed(4), wed(5)];
  assert.deepEqual(await dates(sub), expected);
  assert.equal((await cut(sub, 2)).time, '15:00');
  assert.equal((await cut(sub, 3)).time, '10:00');
  await L.ensureAppointments(t, L.addDays(W(8), 6), null, sub.id);
  assert.deepEqual(await dates(sub), expected, 'a agenda não recria a semana pulada');
});

test('pacote: último corte vai para a semana seguinte e a semana pulada não volta', async () => {
  const sub = await newClient('package', 4);
  await move(await cut(sub, 4), wed(5));
  await L.ensureAppointments(t, L.addDays(W(8), 6), null, sub.id);
  assert.deepEqual(await dates(sub), [wed(1), wed(2), wed(3), wed(5)]);
});

test('pacote: só anda o necessário e a cobrança em aberto acompanha o 1º corte', async () => {
  const sub = await newClient('package', 2); // cortes nas semanas 1 e 2
  await q(`insert into payments (client_id, subscription_id, month, amount, status, package_no, due_date) values ($1, $2, $3, 100, 'paid', 2, $4)`,
    [sub.clientId, sub.id, wed(3).slice(0, 7), wed(3)]);
  await L.ensureAppointments(t, t, null, sub.id); // pacote 2 liberado: semanas 3 e 4
  await q(`insert into payments (client_id, subscription_id, month, amount, status, package_no, due_date) values ($1, $2, $3, 100, 'pending', 1, $4)`,
    [sub.clientId, sub.id, wed(1).slice(0, 7), wed(1)]);
  await move(await cut(sub, 1), wed(2));
  assert.deepEqual(await dates(sub), [wed(2), wed(3), wed(4), wed(5)]);
  const pays = await q('select package_no, status, month, due_date from payments where subscription_id = $1 order by package_no', [sub.id]);
  assert.deepEqual(pays[0], { packageNo: 1, status: 'pending', month: wed(2).slice(0, 7), dueDate: wed(2) });
  assert.equal(pays[1].dueDate, wed(3), 'pagamento já feito não muda');
  // volta atrás: a semana 1 está livre
  await move(await cut(sub, 2), wed(1));
  assert.deepEqual(await dates(sub), [wed(1), wed(3), wed(4), wed(5)]);
  await assert.rejects(move(await cut(sub, 5), wed(4)), /já tem corte nessa semana/);
});

test('mensal: semana pulada não é falta, não volta sozinha, e o corte seguinte muda de dia', async () => {
  const sub = await newClient('monthly');
  const a = await cut(sub, 1);
  const next = await cut(sub, 3);
  assert.equal(await move(a, thu(3), '16:00'), next.id); // volta só daqui a 2 semanas
  await L.ensureAppointments(wed(1), L.addDays(W(5), 6), null, sub.id);
  assert.deepEqual(await dates(sub), [thu(3), wed(4), wed(5)]);
  assert.equal((await cut(sub, 3)).time, '16:00');
  assert.equal(await L.getAppointment(a.id), null, 'some da agenda e dos relatórios');
  // voltou atrás: traz de volta a semana 2, sem mexer nas outras
  await move(await cut(sub, 3), wed(2));
  assert.deepEqual(await dates(sub), [wed(2), thu(3), wed(4), wed(5)]);
});

test('mensal: ficha do cliente mostra a semana como avisada', async () => {
  const sub = await newClient('monthly');
  await move(await cut(sub, 1), wed(2));
  const m = await L.clientMonth(sub.clientId, W(1).slice(0, 7));
  const w = m.weeks.find((x) => x.weekKey === W(1));
  assert.equal(w.appointment, null);
  assert.equal(w.skipped, true);
  assert.equal(w.traded, false);
});

test('recusa: corte já feito, data passada, longe demais e semana com corte feito', async () => {
  const sub = await newClient('package', 4);
  const a = await cut(sub, 1);
  await assert.rejects(move(a, L.addDays(t, -1)), /hoje em diante/);
  await assert.rejects(move(a, wed(12)), /até 8 semanas/);
  await assert.rejects(move({ ...a, guestName: 'Pedro' }, wed(2)), /convidado/);
  await q(`update appointments set status = 'done' where id = $1`, [(await cut(sub, 2)).id]);
  await assert.rejects(move(a, wed(2)), /já tem corte nessa semana/);
  await q(`update appointments set status = 'done' where id = $1`, [a.id]);
  await assert.rejects(move(a, wed(3)), /ainda não foi realizado/);
});
