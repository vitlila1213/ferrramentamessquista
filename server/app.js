// API Express — usada localmente (server/index.js) e na Vercel (api/index.js).
import express from 'express';
import crypto from 'node:crypto';
import { q, one, tx, hashPassword, checkPassword } from './db.js';
import {
  today, currentMonth, ensureRange, ensureMonth, moveCutToWeek, applyWeekdayChange, httpError as fail,
  publicUser, listClients, getClient, getAppointment, clientMonth, monthReport, dashboard, parseISO, WEEKDAYS, pad,
  weekKey, addDays, clientHistory, backfillFromStart, ensureAppointments, teamReport, cutCommission,
  guestBalance, useGuestCut, undoGuestCut, payPackagesAhead, painelExport, deleteClient,
  launchCut, undoUnpaidCut, paidStamp, updatePayment,
} from './logic.js';
import { publicKey, sendToUser, runReminders } from './push.js';

const app = express();
app.use(express.json({ limit: '1mb' }));

// ---------- helpers ----------
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isMonth = (m) => /^\d{4}-\d{2}$/.test(m || '');
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
// só horários cheios: de meia em meia hora (ex.: 09:00, 09:30)
const isTime = (t) => /^([01]\d|2[0-3]):(00|30)$/.test(t || '');
const SLOT_MSG = 'Escolha um horário cheio (de meia em meia hora).';
const monthQ = (req) => (isMonth(req.query.month) ? req.query.month : currentMonth());
const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer /, '');

function auth(...roles) {
  return wrap(async (req, res, next) => {
    const token = bearer(req);
    const user = token
      ? await one('select u.* from sessions s join users u on u.id = s.user_id where s.token = $1 and u.active', [token])
      : null;
    if (!user) return res.status(401).json({ error: 'Sessão expirada. Entre novamente.' });
    if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Sem permissão.' });
    req.user = user;
    next();
  });
}
const ADMIN = auth('admin');
const STAFF = auth('admin', 'collaborator');
const ANY = auth();

// ---------- auth ----------
app.post('/api/auth/login', wrap(async (req, res) => {
  const login = String(req.body.email || '').trim().toLowerCase();
  const digits = login.replace(/\D/g, '');
  const user = await one(
    `select * from users where active and (lower(email) = $1 or ($2 <> '' and regexp_replace(phone, '\\D', '', 'g') = $2))
      order by (lower(email) = $1) desc limit 1`,
    [login, digits.length >= 8 ? digits : '']
  );
  if (!user || !checkPassword(req.body.password || '', user.passwordHash)) throw fail(401, 'E-mail/telefone ou senha inválidos.');
  const token = crypto.randomBytes(32).toString('hex');
  await q('insert into sessions (token, user_id) values ($1, $2)', [token, user.id]);
  res.json({ token, user: publicUser(user) });
}));

app.post('/api/auth/logout', ANY, wrap(async (req, res) => {
  await q('delete from sessions where token = $1', [bearer(req)]);
  res.json({ ok: true });
}));

app.get('/api/auth/me', ANY, (req, res) => res.json({ user: publicUser(req.user) }));

app.put('/api/auth/password', ANY, wrap(async (req, res) => {
  if (!checkPassword(req.body.current || '', req.user.passwordHash)) throw fail(400, 'Senha atual incorreta.');
  if (String(req.body.password || '').length < 4) throw fail(400, 'A nova senha precisa ter ao menos 4 caracteres.');
  await q('update users set password_hash = $1 where id = $2', [hashPassword(req.body.password), req.user.id]);
  res.json({ ok: true });
}));

// ---------- settings ----------
const SETTINGS_SQL = 'select shop_name, reminder_eve_hour, reminder_day_hour, closed_weekdays from settings where id = 1';
app.get('/api/settings', ANY, wrap(async (req, res) => res.json(await one(SETTINGS_SQL))));
app.put('/api/settings', ADMIN, wrap(async (req, res) => {
  const { shopName, reminderEveHour, reminderDayHour, closedWeekdays } = req.body;
  const clamp = (v) => (v === undefined || v === '' ? null : Math.min(23, Math.max(0, Number(v))));
  const closed = Array.isArray(closedWeekdays)
    ? [...new Set(closedWeekdays.map(Number).filter((d) => d >= 0 && d <= 6))].sort()
    : null;
  if (closed && closed.length > 6) throw fail(400, 'A barbearia precisa abrir pelo menos um dia.');
  await q(
    `update settings set shop_name = coalesce($1, shop_name), reminder_eve_hour = coalesce($2, reminder_eve_hour),
            reminder_day_hour = coalesce($3, reminder_day_hour), closed_weekdays = coalesce($4::smallint[], closed_weekdays) where id = 1`,
    [shopName || null, clamp(reminderEveHour), clamp(reminderDayHour), closed]
  );
  res.json(await one(SETTINGS_SQL));
}));

/** Dias em que a barbearia fecha (0 = domingo). */
const closedDays = async () => (await one('select closed_weekdays from settings where id = 1'))?.closedWeekdays || [0];
const assertOpenWeekday = async (wd) => {
  if ((await closedDays()).includes(Number(wd))) throw fail(400, `A barbearia fecha ${WEEKDAYS[wd].toLowerCase()}. Escolha outro dia.`);
};

// O barbeiro (colaborador) não vê valores.
const isBarber = (req) => req.user?.role === 'collaborator';
const stripMoney = (a) => {
  if (!a) return a;
  const { productsTotal, servicePrice, extrasTotal, ...rest } = a;
  return {
    ...rest,
    extrasTotal: undefined,
    products: (a.products || []).map(({ price, ...p }) => p),
    extras: (a.extras || []).map(({ price, commissionBase, ...x }) => x),
  };
};

// ---------- catálogo: planos, serviços, produtos ----------
// campos: coluna -> 'string' | 'number' | 'number?' (vazio = nulo). No corpo da requisição o nome vem em camelCase.
function crud(table, fields) {
  const cols = Object.keys(fields);
  const key = (c) => c.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
  const val = (f, v) => {
    if (fields[f] === 'number?') return v === '' || v === null || v === undefined ? null : Number(v);
    return fields[f] === 'number' ? Number(v || 0) : String(v ?? '');
  };
  app.get(`/api/${table}`, ANY, wrap(async (req, res) => {
    const rows = await q(`select * from ${table} order by name`);
    // barbeiro e cliente não veem valores
    // admin vê tudo; o barbeiro vê o valor dos planos (para lançar clientes), mas não de serviços/produtos
    const showPrice = req.user.role === 'admin' || (table === 'plans' && req.user.role === 'collaborator');
    res.json(showPrice ? rows : rows.map(({ price, priceCollaborator, ...r }) => r));
  }));
  app.post(`/api/${table}`, ADMIN, wrap(async (req, res) => {
    if (!req.body.name) throw fail(400, 'Informe o nome.');
    const row = await one(
      `insert into ${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`,
      cols.map((f) => val(f, req.body[key(f)]))
    );
    res.json(row);
  }));
  app.put(`/api/${table}/:id`, ADMIN, wrap(async (req, res) => {
    const sets = [];
    const params = [];
    for (const f of cols) if (req.body[key(f)] !== undefined) { params.push(val(f, req.body[key(f)])); sets.push(`${f} = $${params.length}`); }
    if (req.body.active !== undefined) { params.push(!!req.body.active); sets.push(`active = $${params.length}`); }
    if (!sets.length) throw fail(400, 'Nada para atualizar.');
    params.push(req.params.id);
    const row = await one(`update ${table} set ${sets.join(', ')} where id = $${params.length} returning *`, params);
    if (!row) throw fail(404, 'Não encontrado.');
    res.json(row);
  }));
  app.delete(`/api/${table}/:id`, ADMIN, wrap(async (req, res) => {
    await q(`update ${table} set active = false where id = $1`, [req.params.id]); // preserva histórico
    res.json({ ok: true });
  }));
}
crud('plans', { name: 'string', price: 'number', description: 'string' });
crud('services', { name: 'string', price: 'number', price_collaborator: 'number?', duration: 'number' });
crud('products', { name: 'string', price: 'number', stock: 'number' });

// ---------- equipe ----------
const USER_COLS = 'id, name, email, phone, role, active, created_at, commission_percent';
// comissão em % (0 a 100); vazio = sem comissão definida
const parseCommission = (v) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!(n >= 0 && n <= 100)) throw fail(400, 'A comissão deve ser de 0 a 100%.');
  return Math.round(n * 100) / 100;
};
app.get('/api/team', STAFF, wrap(async (req, res) => {
  const rows = await q(`select ${USER_COLS} from users where role <> 'client' order by role, name`);
  // só o admin vê as comissões
  res.json(req.user.role === 'admin' ? rows : rows.map(({ commissionPercent, ...r }) => r));
}));
app.post('/api/team', ADMIN, wrap(async (req, res) => {
  const { name, email, phone, password, role } = req.body;
  if (!name || !email || !password) throw fail(400, 'Nome, e-mail e senha são obrigatórios.');
  if (await one('select 1 from users where lower(email) = lower($1)', [email])) throw fail(400, 'E-mail já cadastrado.');
  res.json(await one(
    `insert into users (name, email, phone, role, password_hash, commission_percent)
     values ($1, lower($2), $3, $4, $5, $6) returning ${USER_COLS}`,
    [name, email, phone || '', role === 'admin' ? 'admin' : 'collaborator', hashPassword(password), parseCommission(req.body.commissionPercent) ?? null]
  ));
}));
app.put('/api/team/:id', ADMIN, wrap(async (req, res) => {
  const u = await one(`select * from users where id = $1 and role <> 'client'`, [req.params.id]);
  if (!u) throw fail(404, 'Não encontrado.');
  const self = u.id === req.user.id;
  const { name, email, phone, password, role, active } = req.body;
  const commission = parseCommission(req.body.commissionPercent);
  res.json(await one(
    `update users set name = $2, email = lower($3), phone = $4, password_hash = $5, role = $6, active = $7, commission_percent = $8
      where id = $1 returning ${USER_COLS}`,
    [
      u.id, name || u.name, email || u.email, phone ?? u.phone, password ? hashPassword(password) : u.passwordHash,
      role && !self ? (role === 'admin' ? 'admin' : 'collaborator') : u.role,
      active !== undefined && !self ? !!active : u.active,
      commission === undefined ? u.commissionPercent : commission,
    ]
  ));
}));

// ---------- clientes de assinatura ----------
/** Telefone já usado por outra pessoa? (o login aceita telefone, então ele precisa ser único) */
async function assertPhoneFree(phone, exceptId = null) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 8) return;
  const other = await one(
    `select name from users where regexp_replace(phone, '\\D', '', 'g') = $1 and ($2::uuid is null or id <> $2) and deleted_at is null limit 1`,
    [digits, exceptId]
  );
  if (other) throw fail(400, `Este telefone já é de ${other.name.trim()}. Use outro telefone.`);
}

// Clientes (com valores) só para o administrador; o barbeiro vê apenas a própria agenda.
app.get('/api/clients', STAFF, wrap(async (req, res) => {
  await ensureMonth(currentMonth());
  const list = await listClients();
  if (!isBarber(req)) return res.json(list);
  // barbeiro: só os clientes dele, sem valores nem situação de pagamento
  res.json(list
    .filter((c) => c.subscription?.barberId === req.user.id)
    .map(({ paymentStatus, ...c }) => ({ ...c, subscription: (({ price, ...sub }) => sub)(c.subscription) })));
}));

app.get('/api/clients/:id', ADMIN, wrap(async (req, res) => {
  const c = await getClient(req.params.id);
  if (!c) throw fail(404, 'Cliente não encontrado.');
  res.json(c);
}));

app.get('/api/clients/:id/history', ADMIN, wrap(async (req, res) => {
  res.json(await clientHistory(req.params.id));
}));

const parseDueDay = (v, startDate) => {
  if (v === undefined || v === '' || v === null) {
    const d = isDate(startDate) ? Number(startDate.slice(8, 10)) : Number(today().slice(8, 10));
    return Math.min(d, 28);
  }
  const n = Number(v);
  if (!(n >= 1 && n <= 28)) throw fail(400, 'O dia de vencimento deve ser entre 1 e 28.');
  return n;
};

// cortes por ciclo: vazio = todos os da semana; senão 1 a 8 (ex.: pacote de 4 cortes)
const parseCuts = (v) => {
  if (v === undefined || v === null || v === '' || v === 'all') return null;
  const n = Number(v);
  if (!(n >= 1 && n <= 8)) throw fail(400, 'Cortes por ciclo: escolha de 1 a 8, ou todos os da semana.');
  return n;
};

/** Duas formas de cobrança: pacote de N cortes ou paga todo dia X. */
const parseBilling = (b, fallback = {}) => {
  const mode = b.billingMode ?? fallback.billingMode ?? 'monthly';
  if (!['monthly', 'package'].includes(mode)) throw fail(400, 'Forma de cobrança inválida.');
  if (mode === 'monthly') return { billingMode: 'monthly', cutsPerCycle: null };
  const cuts = parseCuts(b.cutsPerCycle ?? fallback.cutsPerCycle ?? 4) ?? 4;
  return { billingMode: 'package', cutsPerCycle: cuts };
};

async function validateSub(body) {
  const plan = body.planId ? await one('select * from plans where id = $1', [body.planId]) : null;
  if (!plan) throw fail(400, 'Escolha um plano de assinatura.');
  const wd = Number(body.weekday);
  if (!(wd >= 0 && wd <= 6)) throw fail(400, 'Escolha o dia da semana do corte.');
  await assertOpenWeekday(wd);
  if (!isTime(body.time)) throw fail(400, SLOT_MSG);
  return plan;
}
const emptyToNull = (v) => (v === '' || v === undefined ? null : v);

app.post('/api/clients', STAFF, wrap(async (req, res) => {
  const { name, email, phone, password, weekday, time, startDate, defaultServiceId } = req.body;
  // barbeiro cadastra para a própria agenda e escolhe a forma de cobrança; o valor é sempre o do plano
  const barber = isBarber(req);
  const barberId = barber ? req.user.id : req.body.barberId;
  const price = barber ? undefined : req.body.price;
  const { dueDay } = req.body;
  if (!name) throw fail(400, 'Informe o nome do cliente.');
  if (!email && !phone) throw fail(400, 'Informe e-mail ou telefone (usado para o login do cliente).');
  if (email && (await one('select 1 from users where lower(email) = lower($1)', [email]))) throw fail(400, 'E-mail já cadastrado.');
  await assertPhoneFree(phone);
  const plan = await validateSub(req.body);
  const due = parseDueDay(dueDay, startDate);
  const billing = parseBilling(req.body);
  const id = await tx(async (c) => {
    const u = await one(
      `insert into users (name, email, phone, role, password_hash) values ($1, lower($2), $3, 'client', $4) returning id`,
      [name, email || '', phone || '', hashPassword(password || '1234')], c
    );
    await q(
      `insert into subscriptions (client_id, plan_id, price, weekday, time, barber_id, default_service_id, start_date, due_day, cuts_per_cycle, billing_mode)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [u.id, plan.id, price !== undefined && price !== '' ? Number(price) : plan.price, Number(weekday), time,
        emptyToNull(barberId), emptyToNull(defaultServiceId), isDate(startDate) ? startDate : today(), due,
        billing.cutsPerCycle, billing.billingMode], c
    );
    return u.id;
  });
  const newSub = await one('select id from subscriptions where client_id = $1 order by start_date desc limit 1', [id]);
  if (newSub) await backfillFromStart(newSub.id);
  await ensureMonth(currentMonth());
  const created = await getClient(id);
  res.json(barber ? { id: created.id, name: created.name } : created);
}));

app.put('/api/clients/:id', ADMIN, wrap(async (req, res) => {
  const c = await one(`select * from users where id = $1 and role = 'client'`, [req.params.id]);
  if (!c) throw fail(404, 'Cliente não encontrado.');
  if (c.deletedAt) throw fail(400, 'Este cadastro foi apagado. Só o histórico continua disponível.');
  const { name, email, phone, password, active } = req.body;
  if (email && email.toLowerCase() !== c.email && (await one('select 1 from users where lower(email) = lower($1) and id <> $2', [email, c.id]))) {
    throw fail(400, 'E-mail já cadastrado.');
  }
  if (phone !== undefined && phone !== c.phone) await assertPhoneFree(phone, c.id);
  let backfillSub = null;
  await tx(async (cl) => {
    await q(
      'update users set name = $2, email = lower($3), phone = $4, password_hash = $5, active = $6 where id = $1',
      [c.id, name || c.name, email ?? c.email, phone ?? c.phone, password ? hashPassword(password) : c.passwordHash,
        active !== undefined ? !!active : c.active], cl
    );
    const b = req.body.subscription;
    if (!b) return;
    const sub = await one(`select * from subscriptions where client_id = $1 and status <> 'canceled' order by start_date desc limit 1`, [c.id], cl);
    if (!sub) {
      const plan = await validateSub(b);
      await q(
        `insert into subscriptions (client_id, plan_id, price, weekday, time, barber_id, default_service_id, start_date, due_day, cuts_per_cycle, billing_mode)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [c.id, plan.id, b.price !== undefined && b.price !== '' ? Number(b.price) : plan.price, Number(b.weekday), b.time,
          emptyToNull(b.barberId), emptyToNull(b.defaultServiceId), isDate(b.startDate) ? b.startDate : today(),
          parseDueDay(b.dueDay, b.startDate), parseBilling(b).cutsPerCycle, parseBilling(b).billingMode], cl
      );
      return;
    }
    const next = { ...sub };
    if (b.planId && b.planId !== sub.planId) {
      const plan = await one('select * from plans where id = $1', [b.planId], cl);
      if (!plan) throw fail(400, 'Plano inválido.');
      next.planId = plan.id;
      if (b.price === undefined || b.price === '') next.price = plan.price;
    }
    if (b.price !== undefined && b.price !== '') next.price = Number(b.price);
    if (b.weekday !== undefined && Number(b.weekday) !== Number(sub.weekday)) {
      await assertOpenWeekday(b.weekday);
      next.weekday = Number(b.weekday);
    }
    if (b.dueDay !== undefined && b.dueDay !== '') next.dueDay = parseDueDay(b.dueDay);
    if (b.billingMode !== undefined || b.cutsPerCycle !== undefined) Object.assign(next, parseBilling(b, sub));
    if (b.startDate !== undefined && b.startDate !== sub.startDate) {
      if (!isDate(b.startDate)) throw fail(400, 'Data de início inválida.');
      next.startDate = b.startDate;
    }
    if (b.time && b.time !== sub.time) { if (!isTime(b.time)) throw fail(400, SLOT_MSG); next.time = b.time; }
    if (b.barberId !== undefined) next.barberId = emptyToNull(b.barberId);
    if (b.defaultServiceId !== undefined) next.defaultServiceId = emptyToNull(b.defaultServiceId);
    if (b.status && ['active', 'paused', 'canceled'].includes(b.status)) next.status = b.status;
    if (next.status === 'canceled' && sub.status !== 'canceled') next.endDate = today();

    await q(
      `update subscriptions set plan_id = $2, price = $3, weekday = $4, time = $5, barber_id = $6, default_service_id = $7,
              status = $8, end_date = $9, due_day = $10, cuts_per_cycle = $11, billing_mode = $12, start_date = $13 where id = $1`,
      [sub.id, next.planId, next.price, next.weekday, next.time, next.barberId, next.defaultServiceId, next.status, next.endDate,
        next.dueDay, next.cutsPerCycle, next.billingMode, next.startDate], cl
    );
    if (next.status === 'canceled' && sub.status !== 'canceled') {
      await q(`delete from appointments where subscription_id = $1 and status = 'scheduled' and date > $2`, [sub.id, today()], cl);
    } else if (next.status === 'paused' && sub.status !== 'paused') {
      await q(`delete from appointments where subscription_id = $1 and status = 'scheduled' and date >= $2`, [sub.id, today()], cl);
    } else if (Number(next.weekday) !== Number(sub.weekday) || next.time !== sub.time) {
      await applyWeekdayChange(next, cl);
    }
    // início mudou: tira cortes ainda não feitos antes do novo início (os novos são gerados a seguir)
    if (next.startDate !== sub.startDate) {
      backfillSub = sub.id;
      // o 1º corte é o próprio dia de início: o corte daquela semana vai para essa data
      await q(
        `update appointments set date = $2::date, notified_eve = null, notified_day = null
          where subscription_id = $1 and week_key = date_trunc('week', $2::date)::date and date <> $2::date
            and guest_name is null and status <> 'transferred'`,
        [sub.id, next.startDate], cl
      );
      await q(`delete from appointments where subscription_id = $1 and status = 'scheduled' and date < $2::date`, [sub.id, next.startDate], cl);
    }
    // forma de cobrança, pacote ou início mudaram: refaz as cobranças em aberto (as pagas ficam)
    if (next.startDate !== sub.startDate || next.billingMode !== sub.billingMode || next.cutsPerCycle !== sub.cutsPerCycle) {
      await q(`delete from payments where subscription_id = $1 and status = 'pending'`, [sub.id], cl);
    }
    // valor/plano mudou: as cobranças em aberto passam a usar o valor novo (as pagas ficam como foram)
    if (Number(next.price) !== Number(sub.price)) {
      await q(`update payments set amount = $2 where subscription_id = $1 and status = 'pending'`, [sub.id, next.price], cl);
    }
  });
  // início foi para o passado: cria os cortes que faltam desde o início (já como realizados)
  if (backfillSub) await backfillFromStart(backfillSub);
  await ensureMonth(currentMonth());
  res.json(await getClient(c.id));
}));

// Apagar cliente: tira o cadastro (lista, login, próximos cortes, cobranças em aberto)
// e mantém o histórico dos cortes feitos e dos pagamentos recebidos.
app.delete('/api/clients/:id', ADMIN, wrap(async (req, res) => {
  res.json({ ok: true, ...(await deleteClient(req.params.id)) });
}));

app.get('/api/clients/:id/month', ADMIN, wrap(async (req, res) => {
  res.json(await clientMonth(req.params.id, monthQ(req)));
}));

// ---------- agendamentos ----------
app.get('/api/appointments', STAFF, wrap(async (req, res) => {
  const from = isDate(req.query.from) ? req.query.from : today();
  const to = isDate(req.query.to) ? req.query.to : from;
  await ensureRange(from, to);
  const params = [from, to];
  let extra = '';
  // barbeiro: sempre e só a própria agenda
  const barberId = isBarber(req) ? req.user.id : req.query.barberId;
  if (barberId) { params.push(barberId); extra = ' and barber_id = $3'; }
  const rows = await q(`select * from appointment_view where date between $1::date and $2::date${extra} order by date, time`, params);
  res.json(isBarber(req) ? rows.map(stripMoney) : rows);
}));

/** Barbeiro só mexe nos cortes da própria agenda. */
const assertOwn = (req, a) => {
  if (isBarber(req) && a.barberId && a.barberId !== req.user.id) throw fail(403, 'Este corte é da agenda de outro barbeiro.');
};

app.put('/api/appointments/:id', STAFF, wrap(async (req, res) => {
  const a = await getAppointment(req.params.id);
  if (!a) throw fail(404, 'Agendamento não encontrado.');
  assertOwn(req, a);
  const { date, time, serviceId, notes } = req.body;
  const barberId = isBarber(req) ? undefined : req.body.barberId; // barbeiro não troca o barbeiro
  const moved = (date && date !== a.date) || (time && time !== a.time);
  if (moved) {
    if (req.user.role !== 'admin') throw fail(403, 'Apenas o administrador pode realocar o dia do cliente.');
    if (date && !isDate(date)) throw fail(400, 'Data inválida.');
    if (time && time !== a.time && !isTime(time)) throw fail(400, SLOT_MSG);
    if (date && date !== a.date) await assertOpenWeekday(parseISO(date).getDay());
  }
  // outra semana (cliente avisou que não vem): no plano mensal quem fica valendo é o corte da semana nova
  const otherWeek = moved && date && weekKey(date) !== a.weekKey;
  const id = otherWeek ? await moveCutToWeek(a, date, time || a.time) : a.id;
  await q(
    `update appointments set date = $2, time = $3, service_id = $4, barber_id = $5, notes = $6,
            notified_eve = case when $7 then null else notified_eve end,
            notified_day = case when $7 then null else notified_day end
      where id = $1`,
    [id, date || a.date, time || a.time, serviceId !== undefined ? emptyToNull(serviceId) : a.serviceId,
      barberId !== undefined ? emptyToNull(barberId) : a.barberId, notes !== undefined ? String(notes) : a.notes, !!moved]
  );
  const updated = await getAppointment(id);
  if (moved) {
    const d = parseISO(updated.date);
    await sendToUser(updated.clientId, {
      title: updated.guestName ? `O corte de ${updated.guestName} foi remarcado 📅` : 'Seu corte foi remarcado 📅',
      body: `Novo horário: ${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)} às ${updated.time}.`,
      url: '/',
    }).catch(() => {});
  }
  res.json(isBarber(req) ? stripMoney(updated) : updated);
}));

// ---------- corte com parente ou amigo (desconta do total do cliente) ----------
const isUUID = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v || '');
const brDate = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

async function guestSub(req) {
  if (!isUUID(req.params.id)) throw fail(404, 'Cliente não encontrado.');
  const sub = await one(`select * from subscriptions where client_id = $1 and status = 'active' order by start_date desc limit 1`, [req.params.id]);
  if (!sub) throw fail(400, 'Este cliente não tem assinatura ativa.');
  if (isBarber(req) && sub.barberId !== req.user.id) throw fail(403, 'Este cliente é de outro barbeiro.');
  return sub;
}

app.get('/api/clients/:id/guest-balance', STAFF, wrap(async (req, res) => {
  const sub = await guestSub(req);
  res.json({ ...(await guestBalance(sub)), billingMode: sub.billingMode, time: sub.time, barberId: sub.barberId, serviceId: sub.defaultServiceId });
}));

app.post('/api/clients/:id/guest-cuts', STAFF, wrap(async (req, res) => {
  const sub = await guestSub(req);
  const { date, time, takeId, serviceId, status = 'scheduled' } = req.body;
  const guestName = String(req.body.guestName || '').trim().slice(0, 60);
  const relation = String(req.body.relation || '').trim().slice(0, 30) || null;
  if (guestName.length < 2) throw fail(400, 'Informe o nome do parente ou amigo.');
  if (!isDate(date)) throw fail(400, 'Escolha a data do corte.');
  if (!isTime(time)) throw fail(400, SLOT_MSG);
  if (!['scheduled', 'done'].includes(status)) throw fail(400, 'Status inválido.');
  if (status === 'done' && date > today()) throw fail(400, 'Um corte em data futura não pode entrar como realizado.');
  if (status === 'done' && !isUUID(serviceId)) throw fail(400, 'Escolha o serviço realizado.');
  await assertOpenWeekday(parseISO(date).getDay());
  const balance = await guestBalance(sub);
  if (!balance.available.length) {
    throw fail(400, sub.billingMode === 'package'
      ? 'Não há corte sobrando neste pacote. Renove o pacote para usar com um convidado.'
      : 'Não há corte sobrando neste mês para usar com um convidado.');
  }
  if (date < balance.start || date > balance.end) throw fail(400, `A data precisa estar entre ${brDate(balance.start)} e ${brDate(balance.end)} (${balance.label}).`);
  const take = takeId ? balance.available.find((c) => c.id === takeId) : balance.available.at(-1);
  if (!take) throw fail(400, 'Esse corte não está mais disponível para troca. Abra de novo e escolha outro.');
  const barberId = isBarber(req) ? req.user.id : isUUID(req.body.barberId) ? req.body.barberId : sub.barberId;
  const made = await useGuestCut(sub, {
    takeId: take.id, date, time, guestName, relation, status, barberId, userId: req.user.id, serviceId: isUUID(serviceId) ? serviceId : null,
  });
  const after = await guestBalance(sub);
  await sendToUser(sub.clientId, {
    title: `Corte para ${guestName} ✂️`,
    body: `${brDate(date)} às ${time}. Desconta 1 corte do seu plano: ${after.available.length === 1 ? 'resta 1 corte seu' : `restam ${after.available.length} cortes seus`}.`,
    url: '/',
  }).catch(() => {});
  res.json({ id: made.id, takenDate: made.takenDate, remaining: after.available.length });
}));

// Lança um corte já feito (hoje ou dia que passou): usa um corte liberado ou, se o pacote acabou,
// deixa a cobrança do próximo pendente. (/unpaid-cut: nome antigo, para apps ainda não atualizados)
app.post(['/api/clients/:id/launch-cut', '/api/clients/:id/unpaid-cut'], ADMIN, wrap(async (req, res) => {
  const sub = await guestSub(req);
  const { date, time, serviceId } = req.body;
  if (!isDate(date)) throw fail(400, 'Escolha a data do corte.');
  if (!isTime(time)) throw fail(400, SLOT_MSG);
  if (!isUUID(serviceId)) throw fail(400, 'Escolha o serviço realizado.');
  await assertOpenWeekday(parseISO(date).getDay());
  const barberId = isUUID(req.body.barberId) ? req.body.barberId : sub.barberId;
  res.json(await launchCut(sub.id, { date, time, serviceId, barberId, userId: req.user.id }));
}));

app.delete('/api/appointments/:id/guest', STAFF, wrap(async (req, res) => {
  const a = isUUID(req.params.id) ? await getAppointment(req.params.id) : null;
  if (!a || !a.guestName) throw fail(404, 'Corte de convidado não encontrado.');
  assertOwn(req, a);
  await undoGuestCut(a);
  res.json({ ok: true });
}));

app.post('/api/appointments/:id/status', STAFF, wrap(async (req, res) => {
  const a = await getAppointment(req.params.id);
  if (!a) throw fail(404, 'Agendamento não encontrado.');
  assertOwn(req, a);
  const { status, serviceId, products, extras, notes } = req.body;
  if (!['scheduled', 'done', 'missed'].includes(status)) throw fail(400, 'Status inválido.');
  if (status === 'done' && a.date > today()) throw fail(400, 'Não é possível concluir um corte em data futura. Realoque para hoje primeiro.');
  // reabrir um corte lançado sem pagamento desfaz o lançamento
  if (status === 'scheduled' && (await undoUnpaidCut(a))) return res.json({ id: a.id, removed: true });
  const svc = serviceId !== undefined ? emptyToNull(serviceId) : a.serviceId;
  if (status === 'done' && !svc) throw fail(400, 'Escolha o serviço realizado.');
  const done = status === 'done';

  await tx(async (c) => {
    await q(
      `update appointments set status = $2, service_id = $3, notes = $4,
              completed_at = case when $5 then now() else null end,
              completed_by = case when $5 then $6::uuid else null end,
              barber_id = case when $5 and barber_id is null and $7 then $6::uuid else barber_id end
        where id = $1`,
      [a.id, status, svc, notes !== undefined ? String(notes) : a.notes, done, req.user.id, req.user.role === 'collaborator'], c
    );
    // serviços adicionais cobrados à parte (ex.: bigode): substitui a lista do corte
    if (Array.isArray(extras)) {
      await q('delete from appointment_extras where appointment_id = $1', [a.id], c);
      for (const x of extras) {
        if (!x.serviceId) continue;
        const sv = await one('select name, price, price_collaborator from services where id = $1', [x.serviceId], c);
        if (!sv) continue;
        await q(
          'insert into appointment_extras (appointment_id, service_id, name, price, price_collaborator) values ($1, $2, $3, $4, $5)',
          [a.id, x.serviceId, sv.name, sv.price, sv.priceCollaborator], c
        );
      }
    }
    if (Array.isArray(products)) {
      // devolve o estoque anterior e baixa o novo
      const old = await q('delete from appointment_products where appointment_id = $1 returning product_id, qty', [a.id], c);
      for (const p of old) if (p.productId) await q('update products set stock = stock + $2 where id = $1', [p.productId, p.qty], c);
      for (const p of products) {
        const qty = Number(p.qty);
        if (!p.productId || !(qty > 0)) continue;
        const prod = await one('update products set stock = stock - $2 where id = $1 returning name, price', [p.productId, qty], c);
        if (!prod) continue;
        await q('insert into appointment_products (appointment_id, product_id, name, qty, price) values ($1, $2, $3, $4, $5)',
          [a.id, p.productId, prod.name, qty, prod.price], c);
      }
    }
  });
  const updated = await getAppointment(a.id);
  res.json(isBarber(req) ? stripMoney(updated) : updated);
}));

// ---------- pagamentos ----------
/** Dia em que o cliente pagou (vazio = hoje). */
const parsePaidOn = (v) => {
  if (v === undefined || v === null || v === '') return null;
  if (!realDate(v)) throw fail(400, 'Data do pagamento inválida.');
  if (v > today()) throw fail(400, 'A data do pagamento não pode ser depois de hoje.');
  return v;
};
app.get('/api/payments', ADMIN, wrap(async (req, res) => {
  const month = monthQ(req);
  await ensureMonth(month);
  res.json(await q('select p.*, u.name as client_name from payments p join users u on u.id = p.client_id where month = $1 order by u.name', [month]));
}));
// Renovação: registra o pagamento de um mês que ainda não tem cobrança (ex.: o próximo mês).
app.post('/api/payments/renew', ADMIN, wrap(async (req, res) => {
  const { clientId, month, method, packageNo, dueDate } = req.body;
  if (!isMonth(month)) throw fail(400, 'Mês inválido.');
  const sub = await one(`select * from subscriptions where client_id = $1 and status = 'active' order by start_date desc limit 1`, [clientId]);
  if (!sub) throw fail(404, 'Assinatura ativa não encontrada.');
  const pkg = Number(packageNo) > 0 ? Number(packageNo) : 0; // 0 = mensal
  const p = await one(
    `insert into payments (client_id, subscription_id, month, amount, status, paid_at, method, package_no, due_date)
     values ($1, $2, $3, $4, 'paid', coalesce($8::timestamptz, now()), $5, $6, $7)
     on conflict (subscription_id, month, package_no) do update set status = 'paid', paid_at = excluded.paid_at, method = excluded.method
     returning *`,
    [clientId, sub.id, month, sub.price, method || 'pix', pkg, isDate(dueDate) ? dueDate : null, paidStamp(parsePaidOn(req.body.paidOn))]
  );
  // pacote renovado: libera os cortes do novo pacote na agenda
  await ensureAppointments(today(), today(), null, sub.id);
  res.json(p);
}));

// Pagamento adiantado: paga de uma vez vários pacotes (ou semanas, no pacote de 1 corte).
app.post('/api/payments/advance', ADMIN, wrap(async (req, res) => {
  const { clientId, count, method } = req.body;
  const sub = await one(`select * from subscriptions where client_id = $1 and status = 'active' order by start_date desc limit 1`, [clientId]);
  if (!sub) throw fail(404, 'Assinatura ativa não encontrada.');
  res.json(await payPackagesAhead(sub, count, method || 'pix', undefined, parsePaidOn(req.body.paidOn)));
}));

app.post('/api/payments/:id', ADMIN, wrap(async (req, res) => {
  const { status, method, amount } = req.body;
  const p = await updatePayment(req.params.id, {
    status: ['paid', 'pending'].includes(status) ? status : null, method, amount: amount !== undefined ? Number(amount) : null, paidOn: parsePaidOn(req.body.paidOn),
  });
  if (!p) throw fail(404, 'Cobrança não encontrada.');
  // pacote: pagar/estornar libera ou tira os cortes do pacote na agenda
  if (Number(p.packageNo) > 0) await ensureAppointments(today(), today(), null, p.subscriptionId);
  res.json(p);
}));

// ---------- dashboard e relatórios ----------
app.get('/api/dashboard', ADMIN, wrap(async (req, res) => res.json(await dashboard(monthQ(req)))));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const barberQ = (req) => (UUID.test(req.query.barberId || '') ? req.query.barberId : null);
app.get('/api/reports', ADMIN, wrap(async (req, res) => res.json(await monthReport(monthQ(req), barberQ(req)))));

// Exportação completa por período para o Painel Mesquita (v1).
const realDate = (d) => isDate(d) && parseISO(d).getMonth() + 1 === Number(d.slice(5, 7)) && parseISO(d).getDate() === Number(d.slice(8, 10));
app.get('/api/reports/painel', ADMIN, wrap(async (req, res) => {
  const { from, to } = req.query;
  if (!realDate(from) || !realDate(to)) throw fail(400, 'Informe a data inicial e a final no formato AAAA-MM-DD.');
  if (from > to) throw fail(400, 'A data inicial precisa ser antes (ou igual) à data final.');
  const days = Math.round((parseISO(to) - parseISO(from)) / 86400000) + 1;
  if (days > 400) throw fail(400, `O período pode ter no máximo 400 dias (este tem ${days}).`);
  res.json(await painelExport(from, to));
}));

// O que cada colaborador fez no mês (cortes, serviços, adicionais e comissão).
app.get('/api/reports/team', ADMIN, wrap(async (req, res) => res.json(await teamReport(monthQ(req), barberQ(req)))));

// Relatório semanal (segunda a domingo): um corte por cliente na semana.
app.get('/api/reports/week', ADMIN, wrap(async (req, res) => {
  const from = weekKey(isDate(req.query.start) ? req.query.start : today());
  const to = addDays(from, 6);
  await ensureRange(from, to);
  const t = today();
  const rows = await q(
    `select v.*, coalesce(p.name, '') as plan_name, s.price, s.status as subscription_status,
            coalesce(pay.status, 'none') as payment_status, pay.id as payment_id
       from appointment_view v
       join subscriptions s on s.id = v.subscription_id
       left join plans p on p.id = s.plan_id
       left join lateral (
         select id, status from payments x
          where x.subscription_id = s.id and x.month = to_char(v.date, 'YYYY-MM')
          order by (x.status = 'pending') desc, x.package_no limit 1) pay on true
      where v.date between $1::date and $2::date and ($3::uuid is null or v.barber_id = $3)
      order by v.date, v.time, v.client_name`,
    [from, to, barberQ(req)]
  );
  for (const r of rows) r.situation = r.status === 'scheduled' ? (r.date < t ? 'missed' : 'upcoming') : r.status;
  const extrasTotal = Math.round(rows.reduce((s, r) => s + Number(r.extrasTotal || 0), 0) * 100) / 100;
  const count = (s) => rows.filter((r) => r.situation === s).length;
  const done = count('done');
  const missed = count('missed');
  const byDay = {};
  for (const r of rows) byDay[r.date] = (byDay[r.date] || 0) + 1;
  res.json({
    from,
    to,
    rows,
    byDay,
    totals: {
      total: rows.length,
      done,
      missed,
      upcoming: count('upcoming'),
      attendance: done + missed ? Math.round((done / (done + missed)) * 100) : null,
      productsTotal: Math.round(rows.reduce((s, r) => s + Number(r.productsTotal || 0), 0) * 100) / 100,
      extrasTotal,
    },
  });
}));

// ---------- área do cliente ----------
app.get('/api/me/overview', auth('client'), wrap(async (req, res) => {
  const month = monthQ(req);
  const data = await clientMonth(req.user.id, month);
  const [client, history, settings] = await Promise.all([
    getClient(req.user.id),
    q(`select * from appointment_view where client_id = $1 and status = 'done' order by date desc limit 12`, [req.user.id]),
    one(SETTINGS_SQL),
  ]);
  res.json({ client, ...data, history, settings });
}));

// ---------- ganhos do barbeiro (comissão sobre os cortes de assinatura que ele fez) ----------
app.get('/api/me/earnings', STAFF, wrap(async (req, res) => {
  const month = monthQ(req);
  // admin pode consultar um barbeiro (?barberId=); barbeiro vê só o dele
  const barberId = isBarber(req) ? req.user.id : (req.query.barberId || req.user.id);
  const who = await one('select id, name, commission_percent from users where id = $1', [barberId]);
  if (!who) throw fail(404, 'Barbeiro não encontrado.');
  const pct = who.commissionPercent == null ? null : Number(who.commissionPercent);
  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const last = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const cuts = await q(
    `select id, date, time, client_name, guest_name, service_name, service_price, extras from appointment_view
      where barber_id = $1 and status = 'done' and date between $2::date and $3::date order by date, time`,
    [barberId, first, last]
  );
  const r2 = (v) => Math.round(v * 100) / 100;
  const rows = cuts.map((c) => ({
    id: c.id, date: c.date, time: c.time, clientName: c.clientName, guestName: c.guestName, serviceName: c.serviceName || 'Corte',
    extras: (c.extras || []).map((x) => x.name),
    // comissão sobre o serviço do corte + os adicionais que ele fez
    commission: cutCommission(c, pct),
  }));
  const total = rows.reduce((acc, r) => acc + (r.commission || 0), 0);
  const upcoming = await one(
    `select count(*)::int as n from appointments where barber_id = $1 and status = 'scheduled' and date between $2::date and $3::date and date >= $4::date`,
    [barberId, first, last, today()]
  );
  res.json({
    month, name: who.name, commissionPercent: pct, cuts: rows.length, upcoming: upcoming.n,
    earnings: pct == null ? null : r2(total), rows,
  });
}));

// ---------- push ----------
app.get('/api/push/key', wrap(async (req, res) => res.json({ publicKey: await publicKey() })));
app.post('/api/push/subscribe', ANY, wrap(async (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys) throw fail(400, 'Inscrição inválida.');
  await q(
    `insert into push_subscriptions (user_id, endpoint, keys) values ($1, $2, $3)
     on conflict (endpoint) do update set user_id = excluded.user_id, keys = excluded.keys`,
    [req.user.id, endpoint, keys]
  );
  res.json({ ok: true });
}));
app.post('/api/push/unsubscribe', ANY, wrap(async (req, res) => {
  await q('delete from push_subscriptions where endpoint = $1', [req.body?.endpoint || '']);
  res.json({ ok: true });
}));
app.post('/api/push/test', ANY, wrap(async (req, res) => {
  const target = req.user.role === 'admin' && req.body?.userId ? req.body.userId : req.user.id;
  const sent = await sendToUser(target, {
    title: 'Barbearia Mesquita ✂️',
    body: 'Notificações ativadas! Você será avisado 1 dia antes e no dia do seu corte.',
    url: '/',
  });
  res.json({ sent });
}));
app.post('/api/push/run', ADMIN, wrap(async (req, res) => res.json(await runReminders())));

// Lembretes agendados (Vercel Cron / Supabase pg_cron). Protegido por CRON_SECRET.
app.all('/api/cron/reminders', wrap(async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || bearer(req) !== secret) return res.status(401).json({ error: 'unauthorized' });
  res.json(await runReminders());
}));

// Diagnóstico sem expor segredos: diz só se as variáveis existem e o código do erro.
app.get('/api/health', async (req, res) => {
  const env = { DATABASE_URL: !!process.env.DATABASE_URL, CRON_SECRET: !!process.env.CRON_SECRET };
  try {
    await one('select 1 as ok');
    res.json({ ok: true, today: today(), env, version: (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7) });
  } catch (e) {
    res.status(500).json({ ok: false, env, error: e.code || e.message.replace(/postgres(ql)?:\/\/\S+/g, '[url]') });
  }
});

// ---------- erros ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));
app.use((err, req, res, next) => {
  let status = err.status;
  let message = err.message;
  if (!status && err.code === '23505') { status = 400; message = 'Já existe um corte para este cliente nesta semana.'; }
  if (!status && err.code === '23514') { status = 400; message = 'A data precisa estar dentro da mesma semana.'; }
  if (!status) console.error(err);
  res.status(status || 500).json({ error: status ? message : 'Erro interno no servidor.' });
});

export default app;
