// Regras de negócio da assinatura: 1 corte por semana (segunda a domingo).
import { q, one } from './db.js';

// ---------- datas (horário local de Brasília, formato YYYY-MM-DD) ----------
export const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseISO = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const today = () => toISO(new Date());
export const addDays = (s, n) => {
  const d = parseISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const currentMonth = () => today().slice(0, 7);
export const weekday = (s) => parseISO(s).getDay(); // 0=dom ... 6=sáb
/** Segunda-feira da semana da data (chave da semana). */
export const weekKey = (s) => {
  const wd = weekday(s);
  return addDays(s, wd === 0 ? -6 : 1 - wd);
};
export const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};
export const monthFirst = (m) => `${m}-01`;
export const monthLast = (m) => `${m}-${pad(daysInMonth(m))}`;
export const shiftMonth = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- geração automática ----------
/** Garante 1 agendamento por semana para cada assinatura ativa nos dias do intervalo. */
export async function ensureAppointments(from, to, client) {
  // assinaturas sem limite de cortes: todos os da semana
  await q(
    `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id)
     select s.client_id, s.id, d::date, s.time, date_trunc('week', d)::date, s.default_service_id, s.barber_id
       from subscriptions s
       cross join generate_series($1::date, $2::date, interval '1 day') d
      where s.status <> 'paused'
        and s.cuts_per_cycle is null
        and extract(dow from d) = s.weekday
        and d::date >= s.start_date
        and (s.end_date is null or d::date <= s.end_date)
     on conflict (subscription_id, week_key) do nothing`,
    [from, to],
    client
  );
  await ensureLimitedAppointments(from, to, client);
}

// ---------- ciclos (de um vencimento ao próximo) ----------
/** Início do ciclo que contém a data: o último dia de vencimento até ela. */
export function cycleStart(date, dueDay) {
  const m = date.slice(0, 7);
  const d = dueDate(m, dueDay);
  return date >= d ? d : dueDate(shiftMonth(m, -1), dueDay);
}
export const cycleEnd = (start, dueDay) => addDays(dueDate(shiftMonth(start.slice(0, 7), 1), dueDay), -1);

/** Assinaturas com pacote (ex.: 4 cortes por ciclo): gera semana a semana até completar o pacote do ciclo. */
async function ensureLimitedAppointments(from, to, client) {
  const subs = await q(
    `select * from subscriptions where status <> 'paused' and cuts_per_cycle is not null
        and start_date <= $2::date and (end_date is null or end_date >= $1::date)`,
    [from, to],
    client
  );
  for (const s of subs) {
    const winFrom = cycleStart(from > s.startDate ? from : s.startDate, s.dueDay);
    const winTo = cycleEnd(cycleStart(to, s.dueDay), s.dueDay);
    const existing = await q(
      'select date, week_key from appointments where subscription_id = $1 and date between $2::date and $3::date',
      [s.id, addDays(winFrom, -6), addDays(winTo, 6)],
      client
    );
    const start = from > s.startDate ? from : s.startDate;
    const end = s.endDate && s.endDate < to ? s.endDate : to;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (weekday(d) !== Number(s.weekday)) continue;
      const wk = weekKey(d);
      if (existing.some((a) => a.weekKey === wk)) continue;
      const cs = cycleStart(d, s.dueDay);
      const used = existing.filter((a) => cycleStart(a.date, s.dueDay) === cs).length;
      if (used >= s.cutsPerCycle) continue; // pacote do ciclo completo
      await q(
        `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id)
         values ($1, $2, $3, $4, $5, $6, $7) on conflict (subscription_id, week_key) do nothing`,
        [s.clientId, s.id, d, s.time, wk, s.defaultServiceId, s.barberId],
        client
      );
      existing.push({ date: d, weekKey: wk });
    }
  }
}

/** Depois de mudar o pacote/vencimento: tira cortes futuros que passam do limite do ciclo. */
export async function enforceCycleLimit(subId, client) {
  const s = await one('select * from subscriptions where id = $1', [subId], client);
  if (!s || !s.cutsPerCycle) return;
  const t = today();
  const appts = await q(
    `select id, date, status from appointments where subscription_id = $1 and date >= $2::date order by date`,
    [s.id, cycleStart(t, s.dueDay)],
    client
  );
  const byCycle = new Map();
  for (const a of appts) {
    const cs = cycleStart(a.date, s.dueDay);
    byCycle.set(cs, [...(byCycle.get(cs) || []), a]);
  }
  for (const list of byCycle.values()) {
    let extra = list.length - s.cutsPerCycle;
    for (let i = list.length - 1; i >= 0 && extra > 0; i--) {
      const a = list[i];
      if (a.status === 'scheduled' && a.date >= t) {
        await q('delete from appointments where id = $1', [a.id], client);
        extra--;
      }
    }
  }
}

/** Uso do ciclo atual: quantos cortes já foram usados do pacote. */
export async function cycleInfo(sub) {
  if (!sub) return null;
  const t = today();
  const start = cycleStart(t, sub.dueDay);
  const end = cycleEnd(start, sub.dueDay);
  const rows = await q(
    `select status, date from appointments where subscription_id = $1 and date between $2::date and $3::date`,
    [sub.id, start, end]
  );
  const used = rows.filter((r) => r.status !== 'scheduled' || r.date < t).length;
  return { start, end, limit: sub.cutsPerCycle || null, total: rows.length, used, remaining: rows.length - used };
}

/** Cria a cobrança mensal (pendente) de cada assinatura ativa no(s) mês(es). Uma única consulta. */
export async function ensurePayments(months, client) {
  const list = (Array.isArray(months) ? months : [months]).filter((m) => m <= currentMonth()); // nada futuro
  if (!list.length) return;
  await q(
    `insert into payments (client_id, subscription_id, month, amount)
     select s.client_id, s.id, m, s.price
       from subscriptions s
       cross join unnest($1::text[]) m
      where s.status <> 'paused'
        and s.start_date <= ((m || '-01')::date + interval '1 month' - interval '1 day')::date
        and (s.end_date is null or s.end_date >= (m || '-01')::date)
     on conflict (subscription_id, month) do nothing`,
    [list],
    client
  );
}

export async function ensureMonth(month) {
  await Promise.all([ensureAppointments(monthFirst(month), monthLast(month)), ensurePayments(month)]);
}

export async function ensureRange(from, to) {
  const months = [];
  for (let m = from.slice(0, 7), i = 0; m <= to.slice(0, 7) && i < 24; i++, m = shiftMonth(m, 1)) months.push(m);
  await Promise.all([ensureAppointments(from, to), ensurePayments(months)]);
}

// ---------- realocação ----------
export function checkRelocation(appt, newDate) {
  if (weekKey(newDate) !== appt.weekKey) {
    throw httpError(400, 'A nova data precisa estar na mesma semana (segunda a domingo). O cliente deve cortar 1 vez em cada semana.');
  }
}

/** Ao trocar o dia fixo / horário, move os cortes futuros ainda não realizados (na mesma semana). */
export async function applyWeekdayChange(sub, client) {
  const offset = (Number(sub.weekday) + 6) % 7; // segunda=0 ... domingo=6
  await q(
    `update appointments
        set date = week_key + $2::int, time = $3, notified_eve = null, notified_day = null
      where subscription_id = $1 and status = 'scheduled' and date >= $4::date and week_key + $2::int >= $4::date`,
    [sub.id, offset, sub.time, today()],
    client
  );
}

// ---------- visões ----------
export function publicUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
}

const CLIENT_SQL = `
  select u.id, u.name, u.email, u.phone, u.role, u.active, u.created_at,
         exists (select 1 from push_subscriptions ps where ps.user_id = u.id) as push_enabled,
         (select row_to_json(x) from (
            select s.id, s.plan_id as "planId", s.price, s.weekday, s.time, s.barber_id as "barberId", s.due_day as "dueDay", s.cuts_per_cycle as "cutsPerCycle",
                   s.default_service_id as "defaultServiceId", s.start_date as "startDate", s.end_date as "endDate",
                   s.status, coalesce(p.name, '') as "planName", coalesce(b.name, '') as "barberName"
              from subscriptions s
              left join plans p on p.id = s.plan_id
              left join users b on b.id = s.barber_id
             where s.client_id = u.id
             order by (s.status <> 'canceled') desc, s.start_date desc
             limit 1) x) as subscription,
         (select row_to_json(y) from (
            select a.id, a.date, a.time, a.status from appointments a
             where a.client_id = u.id and a.status = 'scheduled' and a.date >= $1::date
             order by a.date, a.time limit 1) y) as next_appointment,
         (select p.status from payments p where p.client_id = u.id and p.month = $2
           order by (p.status = 'pending') desc limit 1) as payment_status
    from users u
   where u.role = 'client'`;

export async function listClients() {
  return q(`${CLIENT_SQL} order by u.name`, [today(), currentMonth()]);
}
export async function getClient(id) {
  const c = await one(`${CLIENT_SQL} and u.id = $3`, [today(), currentMonth(), id]);
  if (c?.subscription) {
    c.nextDue = await nextDueFor(c.subscription);
    c.cycle = await cycleInfo(c.subscription);
  }
  return c;
}

// ---------- vencimentos / renovação ----------
/** Data de vencimento da mensalidade do mês (dia de vencimento limitado ao fim do mês). */
export const dueDate = (month, dueDay) => `${month}-${pad(Math.min(Number(dueDay || 1), daysInMonth(month)))}`;
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);

/** Próximo vencimento ainda não pago de uma assinatura (este mês ou o próximo). */
export async function nextDueFor(sub, allPays) {
  if (!sub || sub.status !== 'active') return null;
  const t = today();
  const pays = allPays
    ? allPays.filter((p) => p.subscriptionId === sub.id)
    : await q(`select subscription_id, month, status, id, amount from payments where subscription_id = $1 and month >= $2`, [sub.id, shiftMonth(currentMonth(), -3)]);
  // vencida e não paga (meses anteriores ou este)
  const overdue = pays
    .filter((p) => p.status === 'pending' && dueDate(p.month, sub.dueDay) < t)
    .sort((a, b) => a.month.localeCompare(b.month))[0];
  if (overdue) {
    const d = dueDate(overdue.month, sub.dueDay);
    return { month: overdue.month, dueDate: d, daysLeft: daysBetween(t, d), amount: Number(overdue.amount), paymentId: overdue.id, overdue: true };
  }
  for (const m of [currentMonth(), shiftMonth(currentMonth(), 1)]) {
    const d = dueDate(m, sub.dueDay);
    const p = pays.find((x) => x.month === m);
    if (d >= t && p?.status !== 'paid') {
      return { month: m, dueDate: d, daysLeft: daysBetween(t, d), amount: Number(p?.amount ?? sub.price), paymentId: p?.id || null, overdue: false };
    }
  }
  return null;
}

/** Vencidos (não pagos) e vencimentos dos próximos `days` dias. */
export async function dueList(days = 7) {
  const subs = await q(
    `select s.id, s.client_id, s.price, s.due_day, s.status, u.name, u.phone, coalesce(p.name, '') as plan_name
       from subscriptions s join users u on u.id = s.client_id left join plans p on p.id = s.plan_id
      where s.status = 'active'`
  );
  const pays = await q(
    `select subscription_id, month, status, id, amount from payments where month >= $1`,
    [shiftMonth(currentMonth(), -3)]
  );
  const t = today();
  const out = [];
  for (const s of subs) {
    const n = await nextDueFor({ ...s, status: 'active' }, pays);
    if (!n) continue;
    if (n.overdue || n.daysLeft <= days) {
      out.push({ clientId: s.clientId, name: s.name, phone: s.phone, planName: s.planName, ...n });
    }
  }
  out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { today: t, overdue: out.filter((x) => x.overdue), upcoming: out.filter((x) => !x.overdue) };
}

/** Histórico completo do cliente: cortes e pagamentos. */
export async function clientHistory(clientId) {
  const [cuts, payments, sub] = await Promise.all([
    q(
      `select * from appointment_view where client_id = $1 and (status <> 'scheduled' or date < $2)
        order by date desc, time desc limit 200`,
      [clientId, today()]
    ),
    q('select * from payments where client_id = $1 order by month desc limit 60', [clientId]),
    one(`select due_day from subscriptions where client_id = $1 order by (status <> 'canceled') desc, start_date desc limit 1`, [clientId]),
  ]);
  for (const p of payments) p.dueDate = dueDate(p.month, sub?.dueDay);
  const done = cuts.filter((c) => c.status === 'done').length;
  const missed = cuts.length - done;
  const paid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount), 0);
  return { cuts, payments, totals: { done, missed, paid: Math.round(paid * 100) / 100, payments: payments.length } };
}

export async function getAppointment(id) {
  return one('select * from appointment_view where id = $1', [id]);
}

/** Mês completo de um cliente, agrupado por semana. */
export async function clientMonth(clientId, month) {
  await ensureMonth(month);
  const first = monthFirst(month);
  const last = monthLast(month);
  const startWk = weekKey(first);
  const appts = await q(
    `select * from appointment_view where client_id = $1 and week_key between $2::date and $3::date`,
    [clientId, startWk, last]
  );
  const t = today();
  const weeks = [];
  for (let wk = startWk; wk <= last; wk = addDays(wk, 7)) {
    const appointment = appts.find((a) => a.weekKey === wk) || null;
    // a semana aparece no mês em que o corte cai (semanas na virada do mês)
    if (appointment ? !appointment.date.startsWith(month) : !wk.startsWith(month)) continue;
    weeks.push({ weekKey: wk, weekEnd: addDays(wk, 6), appointment, isCurrent: weekKey(t) === wk });
  }
  const payment = await one('select * from payments where client_id = $1 and month = $2', [clientId, month]);
  return { month, weeks, payment };
}

/** Relatório completo por cliente para o mês. */
export async function monthReport(month) {
  await ensureMonth(month);
  const first = monthFirst(month);
  const last = monthLast(month);
  const t = today();
  const [subs, appts, pays, services] = await Promise.all([
    q(
      `select distinct on (s.client_id) s.*, u.name, u.phone, coalesce(p.name, '') as plan_name
         from subscriptions s join users u on u.id = s.client_id left join plans p on p.id = s.plan_id
        where s.status <> 'paused' and s.start_date <= $2::date and (s.end_date is null or s.end_date >= $1::date)
        order by s.client_id, s.start_date desc`,
      [first, last]
    ),
    q('select * from appointment_view where date between $1::date and $2::date', [first, last]),
    q('select * from payments where month = $1', [month]),
    q('select id, name from services'),
  ]);

  const rows = subs.map((sub) => {
    const mine = appts.filter((a) => a.clientId === sub.clientId);
    const done = mine.filter((a) => a.status === 'done');
    const missed = mine.filter((a) => a.status === 'missed' || (a.status === 'scheduled' && a.date < t));
    const upcoming = mine.filter((a) => a.status === 'scheduled' && a.date >= t);
    const pay = pays.find((p) => p.clientId === sub.clientId);
    const servicesUsed = {};
    for (const a of done) {
      const n = services.find((s) => s.id === a.serviceId)?.name || 'Sem serviço';
      servicesUsed[n] = (servicesUsed[n] || 0) + 1;
    }
    const due = done.length + missed.length;
    return {
      clientId: sub.clientId,
      name: sub.name,
      phone: sub.phone,
      planName: sub.planName,
      price: Number(sub.price),
      weekdayName: WEEKDAYS[sub.weekday],
      time: sub.time,
      status: sub.status,
      weeks: mine.length,
      done: done.length,
      missed: missed.length,
      upcoming: upcoming.length,
      attendance: due ? Math.round((done.length / due) * 100) : null,
      datesDone: done.map((a) => a.date).sort(),
      servicesUsed,
      productsTotal: mine.reduce((s, a) => s + Number(a.productsTotal || 0), 0),
      paymentStatus: pay?.status || 'none',
      paymentId: pay?.id || null,
      paidAt: pay?.paidAt || null,
      paid: pay?.status === 'paid' ? Number(pay.amount) : 0,
    };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));

  const r2 = (v) => Math.round(v * 100) / 100;
  const totals = rows.reduce(
    (s, r) => ({
      clients: s.clients + 1,
      expected: s.expected + r.price,
      paid: s.paid + r.paid,
      done: s.done + r.done,
      missed: s.missed + r.missed,
      upcoming: s.upcoming + r.upcoming,
      weeks: s.weeks + r.weeks,
      productsTotal: s.productsTotal + r.productsTotal,
    }),
    { clients: 0, expected: 0, paid: 0, done: 0, missed: 0, upcoming: 0, weeks: 0, productsTotal: 0 }
  );
  totals.expected = r2(totals.expected);
  totals.paid = r2(totals.paid);
  totals.productsTotal = r2(totals.productsTotal);
  totals.pending = r2(totals.expected - totals.paid);
  const due = totals.done + totals.missed;
  totals.attendance = due ? Math.round((totals.done / due) * 100) : null;
  return { month, rows, totals };
}

export async function dashboard(month) {
  const t = today();
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
  await Promise.all([ensurePayments(months), ensureAppointments(t, t)]);

  const [report, hist, todayList, byPlan, active, alerts, missedRows, due] = await Promise.all([
    monthReport(month),
    q(
      `select month,
              coalesce(sum(amount) filter (where status = 'paid'), 0) as paid,
              coalesce(sum(amount) filter (where status <> 'paid'), 0) as pending
         from payments where month = any($1) group by month`,
      [months]
    ),
    q('select * from appointment_view where date = $1 order by time', [t]),
    q(
      `select coalesce(p.name, 'Sem plano') as name, count(*)::int as count, sum(s.price) as revenue
         from subscriptions s left join plans p on p.id = s.plan_id
        where s.status = 'active' group by 1 order by 2 desc`
    ),
    one(`select count(*)::int as n, coalesce(sum(price), 0) as mrr from subscriptions where status = 'active'`),
    q(
      `select * from appointment_view where status = 'scheduled' and date < $1::date
        order by date desc limit 10`,
      [t]
    ),
    q(
      `select client_id, client_name, client_phone, date, time from appointment_view
        where status = 'missed' and date between $1::date and $2::date order by client_name, date`,
      [monthFirst(month), monthLast(month)]
    ),
    dueList(7),
  ]);
  // quem faltou no mês, agrupado por cliente
  const missedMap = new Map();
  for (const r of missedRows) {
    const m = missedMap.get(r.clientId) || { clientId: r.clientId, name: r.clientName, phone: r.clientPhone, dates: [] };
    m.dates.push(r.date);
    missedMap.set(r.clientId, m);
  }
  const missed = [...missedMap.values()].sort((a, b) => b.dates.length - a.dates.length || a.name.localeCompare(b.name));

  return {
    month,
    totals: report.totals,
    activeSubscribers: active.n,
    mrr: Number(active.mrr),
    history: months.map((m) => {
      const h = hist.find((x) => x.month === m);
      return { month: m, paid: Number(h?.paid || 0), pending: Number(h?.pending || 0) };
    }),
    today: todayList,
    byPlan,
    alerts,
    missed,
    due,
  };
}
