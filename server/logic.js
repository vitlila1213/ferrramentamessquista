// Regras de negócio da assinatura: 1 corte por semana (segunda a domingo).
import { load, save, id } from './db.js';

// ---------- datas (sempre em horário local, formato YYYY-MM-DD) ----------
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
  const diff = wd === 0 ? -6 : 1 - wd;
  return addDays(s, diff);
};
export const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};
export const monthDates = (month) =>
  Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`);
export const shiftMonth = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
/** Data da semana `wk` (segunda) que cai no dia da semana `wd`. */
export const dateInWeek = (wk, wd) => addDays(wk, wd === 0 ? 6 : wd - 1);

// ---------- assinatura ----------
// Assinatura cancelada recebe endDate (data do cancelamento); pausada não gera cortes nem cobranças.
const subActiveOn = (sub, date) =>
  sub.status !== 'paused' && sub.startDate <= date && (!sub.endDate || sub.endDate >= date);

const subActiveInMonth = (sub, month) => {
  const first = `${month}-01`;
  const last = `${month}-${pad(daysInMonth(month))}`;
  return sub.status !== 'paused' && sub.startDate <= last && (!sub.endDate || sub.endDate >= first);
};

/** Garante que existe 1 agendamento por semana do mês para cada assinatura ativa. */
export function ensureAppointments(month) {
  const db = load();
  let changed = false;
  for (const sub of db.subscriptions) {
    if (sub.status === 'paused') continue;
    for (const date of monthDates(month)) {
      if (weekday(date) !== Number(sub.weekday)) continue;
      if (!subActiveOn(sub, date)) continue;
      const wk = weekKey(date);
      const exists = db.appointments.some((a) => a.subscriptionId === sub.id && a.weekKey === wk);
      if (exists) continue;
      db.appointments.push({
        id: id(),
        clientId: sub.clientId,
        subscriptionId: sub.id,
        date,
        time: sub.time,
        weekKey: wk,
        serviceId: sub.defaultServiceId || null,
        barberId: sub.barberId || null,
        status: 'scheduled',
        products: [],
        notes: '',
        notified: {},
      });
      changed = true;
    }
  }
  if (changed) save();
}

export function ensureRange(from, to) {
  let m = from.slice(0, 7);
  const end = to.slice(0, 7);
  let guard = 0;
  while (m <= end && guard++ < 24) {
    ensureAppointments(m);
    ensurePayments(m);
    m = shiftMonth(m, 1);
  }
}

/** Cria a cobrança mensal (pendente) de cada assinatura ativa no mês. */
export function ensurePayments(month) {
  const db = load();
  if (month > currentMonth()) return; // não gera cobranças futuras
  let changed = false;
  for (const sub of db.subscriptions) {
    if (!subActiveInMonth(sub, month)) continue;
    if (db.payments.some((p) => p.subscriptionId === sub.id && p.month === month)) continue;
    db.payments.push({
      id: id(),
      clientId: sub.clientId,
      subscriptionId: sub.id,
      month,
      amount: Number(sub.price),
      status: 'pending',
      paidAt: null,
      method: null,
    });
    changed = true;
  }
  if (changed) save();
}

/** Valida e aplica a realocação: a nova data precisa estar na MESMA semana. */
export function relocate(appt, newDate, newTime) {
  const db = load();
  const wk = weekKey(newDate);
  if (wk !== appt.weekKey) {
    const err = new Error(
      'A nova data precisa estar na mesma semana (segunda a domingo). O cliente deve cortar 1 vez em cada semana.'
    );
    err.status = 400;
    throw err;
  }
  const clash = db.appointments.some(
    (a) => a.id !== appt.id && a.subscriptionId === appt.subscriptionId && a.weekKey === wk
  );
  if (clash) {
    const err = new Error('Este cliente já possui um corte nesta semana.');
    err.status = 400;
    throw err;
  }
  appt.date = newDate;
  if (newTime) appt.time = newTime;
  appt.notified = {};
}

/** Ao trocar o dia fixo do cliente, move os cortes futuros ainda não realizados. */
export function applyWeekdayChange(sub) {
  const db = load();
  const t = today();
  for (const a of db.appointments) {
    if (a.subscriptionId !== sub.id || a.status !== 'scheduled' || a.date < t) continue;
    const nd = dateInWeek(a.weekKey, Number(sub.weekday));
    if (nd >= t) {
      a.date = nd;
      a.time = sub.time;
      a.notified = {};
    }
  }
  save();
}

// ---------- visões ----------
export function publicUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
}

export function clientView(client) {
  const db = load();
  const sub = db.subscriptions.find((s) => s.clientId === client.id && s.status !== 'canceled')
    || db.subscriptions.filter((s) => s.clientId === client.id).at(-1);
  const plan = sub && db.plans.find((p) => p.id === sub.planId);
  const barber = sub && db.users.find((u) => u.id === sub.barberId);
  const t = today();
  const next = db.appointments
    .filter((a) => a.clientId === client.id && a.status === 'scheduled' && a.date >= t)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  return {
    ...publicUser(client),
    subscription: sub ? { ...sub, planName: plan?.name || '', barberName: barber?.name || '' } : null,
    nextAppointment: next || null,
    pushEnabled: db.pushSubscriptions.some((p) => p.userId === client.id),
  };
}

export function decorateAppointment(a) {
  const db = load();
  const client = db.users.find((u) => u.id === a.clientId);
  const service = db.services.find((s) => s.id === a.serviceId);
  const barber = db.users.find((u) => u.id === a.barberId);
  const productsTotal = (a.products || []).reduce((s, p) => s + p.qty * p.price, 0);
  return {
    ...a,
    clientName: client?.name || '—',
    clientPhone: client?.phone || '',
    serviceName: service?.name || '',
    barberName: barber?.name || '',
    productsTotal,
  };
}

/** Mês completo de um cliente, agrupado por semana. */
export function clientMonth(clientId, month) {
  ensureAppointments(month);
  ensurePayments(month);
  const db = load();
  const t = today();
  const first = `${month}-01`;
  const last = `${month}-${pad(daysInMonth(month))}`;
  // semanas que tocam o mês
  const weeks = [];
  for (let wk = weekKey(first); wk <= last; wk = addDays(wk, 7)) {
    const appt = db.appointments.find(
      (a) => a.clientId === clientId && a.weekKey === wk
    );
    weeks.push({
      weekKey: wk,
      weekEnd: addDays(wk, 6),
      appointment: appt ? decorateAppointment(appt) : null,
      isCurrent: weekKey(t) === wk,
    });
  }
  const payment = db.payments.find((p) => p.clientId === clientId && p.month === month) || null;
  // mostra só as semanas cujo corte cai neste mês (semanas na virada aparecem no mês do corte)
  const inMonth = weeks.filter((w) => (w.appointment ? w.appointment.date.startsWith(month) : w.weekKey.startsWith(month)));
  return { month, weeks: inMonth, payment };
}

/** Relatório completo por cliente para o mês. */
export function monthReport(month) {
  ensureAppointments(month);
  ensurePayments(month);
  const db = load();
  const t = today();
  const clients = db.users.filter((u) => u.role === 'client');
  const rows = [];
  for (const c of clients) {
    const subs = db.subscriptions.filter((s) => s.clientId === c.id && subActiveInMonth(s, month));
    if (!subs.length) continue;
    const sub = subs.at(-1);
    const plan = db.plans.find((p) => p.id === sub.planId);
    const appts = db.appointments.filter((a) => a.clientId === c.id && a.date.startsWith(month));
    const done = appts.filter((a) => a.status === 'done');
    const missed = appts.filter((a) => a.status === 'missed' || (a.status === 'scheduled' && a.date < t));
    const upcoming = appts.filter((a) => a.status === 'scheduled' && a.date >= t);
    const pay = db.payments.find((p) => p.clientId === c.id && p.month === month);
    const productsTotal = appts.reduce(
      (s, a) => s + (a.products || []).reduce((x, p) => x + p.qty * p.price, 0),
      0
    );
    const servicesUsed = {};
    for (const a of done) {
      const sv = db.services.find((s) => s.id === a.serviceId);
      const n = sv?.name || 'Sem serviço';
      servicesUsed[n] = (servicesUsed[n] || 0) + 1;
    }
    const doneAndDue = done.length + missed.length;
    rows.push({
      clientId: c.id,
      name: c.name,
      phone: c.phone,
      planName: plan?.name || '',
      price: Number(sub.price),
      weekdayName: WEEKDAYS[sub.weekday],
      time: sub.time,
      status: sub.status,
      weeks: appts.length,
      done: done.length,
      missed: missed.length,
      upcoming: upcoming.length,
      attendance: doneAndDue ? Math.round((done.length / doneAndDue) * 100) : null,
      datesDone: done.map((a) => a.date).sort(),
      servicesUsed,
      productsTotal,
      paymentStatus: pay?.status || 'none',
      paymentId: pay?.id || null,
      paidAt: pay?.paidAt || null,
      paid: pay?.status === 'paid' ? pay.amount : 0,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const totals = rows.reduce(
    (t2, r) => ({
      clients: t2.clients + 1,
      expected: t2.expected + r.price,
      paid: t2.paid + r.paid,
      done: t2.done + r.done,
      missed: t2.missed + r.missed,
      upcoming: t2.upcoming + r.upcoming,
      weeks: t2.weeks + r.weeks,
      productsTotal: t2.productsTotal + r.productsTotal,
    }),
    { clients: 0, expected: 0, paid: 0, done: 0, missed: 0, upcoming: 0, weeks: 0, productsTotal: 0 }
  );
  const r2 = (v) => Math.round(v * 100) / 100;
  totals.expected = r2(totals.expected);
  totals.paid = r2(totals.paid);
  totals.productsTotal = r2(totals.productsTotal);
  totals.pending = r2(totals.expected - totals.paid);
  const due = totals.done + totals.missed;
  totals.attendance = due ? Math.round((totals.done / due) * 100) : null;
  return { month, rows, totals };
}

export function dashboard(month) {
  const db = load();
  const report = monthReport(month);
  const history = [];
  for (let i = 5; i >= 0; i--) {
    const m = shiftMonth(month, -i);
    ensurePayments(m);
    const pays = db.payments.filter((p) => p.month === m);
    history.push({
      month: m,
      paid: pays.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0),
      pending: pays.filter((p) => p.status !== 'paid').reduce((s, p) => s + p.amount, 0),
    });
  }
  const t = today();
  ensureAppointments(currentMonth());
  const todayList = db.appointments
    .filter((a) => a.date === t)
    .sort((a, b) => a.time.localeCompare(b.time))
    .map(decorateAppointment);
  const activeSubs = db.subscriptions.filter((s) => s.status === 'active');
  const byPlan = {};
  for (const s of activeSubs) {
    const p = db.plans.find((x) => x.id === s.planId);
    const k = p?.name || 'Sem plano';
    byPlan[k] = byPlan[k] || { name: k, count: 0, revenue: 0 };
    byPlan[k].count++;
    byPlan[k].revenue += Number(s.price);
  }
  // clientes sem corte na semana atual (já passou o dia e não foi)
  const wk = weekKey(t);
  const alerts = db.appointments
    .filter((a) => a.weekKey <= wk && a.status === 'scheduled' && a.date < t)
    .map(decorateAppointment)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 10);
  return {
    month,
    totals: report.totals,
    activeSubscribers: activeSubs.length,
    mrr: activeSubs.reduce((s, x) => s + Number(x.price), 0),
    history,
    today: todayList,
    byPlan: Object.values(byPlan),
    alerts,
  };
}

export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
