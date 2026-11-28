import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { load, save, id, hashPassword, checkPassword } from './db.js';
import {
  today, currentMonth, ensureRange, ensureAppointments, ensurePayments, relocate, applyWeekdayChange,
  publicUser, clientView, decorateAppointment, clientMonth, monthReport, dashboard, parseISO, WEEKDAYS,
} from './logic.js';
import { initPush, publicKey, sendToUser, startScheduler, runReminders } from './push.js';
import { seedIfEmpty } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.API_PORT || 3001);

load();
seedIfEmpty();
initPush();

const app = express();
app.use(express.json({ limit: '1mb' }));

// ---------- helpers ----------
const wrap = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && r.catch) r.catch(next);
  } catch (e) {
    next(e);
  }
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const isMonth = (m) => /^\d{4}-\d{2}$/.test(m || '');
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const isTime = (t) => /^\d{2}:\d{2}$/.test(t || '');
const monthQ = (req) => (isMonth(req.query.month) ? req.query.month : currentMonth());

function auth(...roles) {
  return (req, res, next) => {
    const db = load();
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const session = token && db.sessions.find((s) => s.token === token);
    const user = session && db.users.find((u) => u.id === session.userId && u.active !== false);
    if (!user) return res.status(401).json({ error: 'Sessão expirada. Entre novamente.' });
    if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Sem permissão.' });
    req.user = user;
    next();
  };
}
const ADMIN = auth('admin');
const STAFF = auth('admin', 'collaborator');
const ANY = auth();

// ---------- auth ----------
app.post('/api/auth/login', wrap((req, res) => {
  const db = load();
  const login = String(req.body.email || '').trim().toLowerCase();
  const user = db.users.find(
    (u) => (u.email || '').toLowerCase() === login || (u.phone && u.phone.replace(/\D/g, '') === login.replace(/\D/g, '') && login.replace(/\D/g, '').length >= 8)
  );
  if (!user || user.active === false || !checkPassword(req.body.password || '', user.passwordHash)) {
    throw fail(401, 'E-mail/telefone ou senha inválidos.');
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions.push({ token, userId: user.id, createdAt: new Date().toISOString() });
  save();
  res.json({ token, user: publicUser(user) });
}));

app.post('/api/auth/logout', ANY, wrap((req, res) => {
  const db = load();
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  db.sessions = db.sessions.filter((s) => s.token !== token);
  save();
  res.json({ ok: true });
}));

app.get('/api/auth/me', ANY, (req, res) => res.json({ user: publicUser(req.user) }));

app.put('/api/auth/password', ANY, wrap((req, res) => {
  if (!checkPassword(req.body.current || '', req.user.passwordHash)) throw fail(400, 'Senha atual incorreta.');
  if (String(req.body.password || '').length < 4) throw fail(400, 'A nova senha precisa ter ao menos 4 caracteres.');
  req.user.passwordHash = hashPassword(req.body.password);
  save();
  res.json({ ok: true });
}));

// ---------- settings ----------
app.get('/api/settings', ANY, (req, res) => res.json(load().settings));
app.put('/api/settings', ADMIN, wrap((req, res) => {
  const db = load();
  const { shopName, reminderEveHour, reminderDayHour } = req.body;
  if (shopName) db.settings.shopName = String(shopName);
  if (reminderEveHour !== undefined) db.settings.reminderEveHour = Math.min(23, Math.max(0, Number(reminderEveHour)));
  if (reminderDayHour !== undefined) db.settings.reminderDayHour = Math.min(23, Math.max(0, Number(reminderDayHour)));
  save();
  res.json(db.settings);
}));

// ---------- catálogo: planos, serviços, produtos ----------
function crud(name, fields) {
  app.get(`/api/${name}`, ANY, (req, res) => res.json(load()[name]));
  app.post(`/api/${name}`, ADMIN, wrap((req, res) => {
    const db = load();
    if (!req.body.name) throw fail(400, 'Informe o nome.');
    const item = { id: id(), active: true };
    for (const [f, type] of Object.entries(fields)) item[f] = type === 'number' ? Number(req.body[f] || 0) : String(req.body[f] ?? '');
    db[name].push(item);
    save();
    res.json(item);
  }));
  app.put(`/api/${name}/:id`, ADMIN, wrap((req, res) => {
    const db = load();
    const item = db[name].find((x) => x.id === req.params.id);
    if (!item) throw fail(404, 'Não encontrado.');
    for (const [f, type] of Object.entries(fields)) {
      if (req.body[f] !== undefined) item[f] = type === 'number' ? Number(req.body[f]) : String(req.body[f]);
    }
    if (req.body.active !== undefined) item.active = !!req.body.active;
    save();
    res.json(item);
  }));
  app.delete(`/api/${name}/:id`, ADMIN, wrap((req, res) => {
    const db = load();
    const item = db[name].find((x) => x.id === req.params.id);
    if (!item) throw fail(404, 'Não encontrado.');
    item.active = false; // desativa para preservar histórico
    save();
    res.json({ ok: true });
  }));
}
crud('plans', { name: 'string', price: 'number', description: 'string' });
crud('services', { name: 'string', price: 'number', duration: 'number' });
crud('products', { name: 'string', price: 'number', stock: 'number' });

// ---------- equipe (colaboradores / admins) ----------
app.get('/api/team', STAFF, (req, res) => {
  res.json(load().users.filter((u) => u.role !== 'client').map(publicUser));
});
app.post('/api/team', ADMIN, wrap((req, res) => {
  const db = load();
  const { name, email, phone, password, role } = req.body;
  if (!name || !email || !password) throw fail(400, 'Nome, e-mail e senha são obrigatórios.');
  if (db.users.some((u) => (u.email || '').toLowerCase() === email.toLowerCase())) throw fail(400, 'E-mail já cadastrado.');
  const user = {
    id: id(), name, email: email.toLowerCase(), phone: phone || '', role: role === 'admin' ? 'admin' : 'collaborator',
    passwordHash: hashPassword(password), active: true, createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  save();
  res.json(publicUser(user));
}));
app.put('/api/team/:id', ADMIN, wrap((req, res) => {
  const db = load();
  const u = db.users.find((x) => x.id === req.params.id && x.role !== 'client');
  if (!u) throw fail(404, 'Não encontrado.');
  const { name, email, phone, password, role, active } = req.body;
  if (name) u.name = name;
  if (email) u.email = email.toLowerCase();
  if (phone !== undefined) u.phone = phone;
  if (password) u.passwordHash = hashPassword(password);
  if (role && u.id !== req.user.id) u.role = role === 'admin' ? 'admin' : 'collaborator';
  if (active !== undefined && u.id !== req.user.id) u.active = !!active;
  save();
  res.json(publicUser(u));
}));

// ---------- clientes de assinatura ----------
app.get('/api/clients', STAFF, (req, res) => {
  const db = load();
  ensureAppointments(currentMonth());
  res.json(db.users.filter((u) => u.role === 'client').map(clientView).sort((a, b) => a.name.localeCompare(b.name)));
});

app.get('/api/clients/:id', STAFF, wrap((req, res) => {
  const c = load().users.find((u) => u.id === req.params.id && u.role === 'client');
  if (!c) throw fail(404, 'Cliente não encontrado.');
  res.json(clientView(c));
}));

function validateSub(body) {
  const db = load();
  const plan = db.plans.find((p) => p.id === body.planId);
  if (!plan) throw fail(400, 'Escolha um plano de assinatura.');
  const wd = Number(body.weekday);
  if (!(wd >= 0 && wd <= 6)) throw fail(400, 'Escolha o dia da semana do corte.');
  if (!isTime(body.time)) throw fail(400, 'Informe o horário (HH:MM).');
  return plan;
}

app.post('/api/clients', ADMIN, wrap((req, res) => {
  const db = load();
  const { name, email, phone, password, planId, weekday, time, barberId, startDate, price, defaultServiceId } = req.body;
  if (!name) throw fail(400, 'Informe o nome do cliente.');
  if (!email && !phone) throw fail(400, 'Informe e-mail ou telefone (usado para o login do cliente).');
  if (email && db.users.some((u) => (u.email || '').toLowerCase() === email.toLowerCase())) throw fail(400, 'E-mail já cadastrado.');
  const plan = validateSub(req.body);
  const user = {
    id: id(), name, email: (email || '').toLowerCase(), phone: phone || '', role: 'client',
    passwordHash: hashPassword(password || '1234'), active: true, createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  db.subscriptions.push({
    id: id(), clientId: user.id, planId, price: price !== undefined && price !== '' ? Number(price) : plan.price,
    weekday: Number(weekday), time, barberId: barberId || null, defaultServiceId: defaultServiceId || null,
    startDate: isDate(startDate) ? startDate : today(), endDate: null, status: 'active',
  });
  save();
  ensureRange(today(), today());
  res.json(clientView(user));
}));

app.put('/api/clients/:id', ADMIN, wrap((req, res) => {
  const db = load();
  const c = db.users.find((u) => u.id === req.params.id && u.role === 'client');
  if (!c) throw fail(404, 'Cliente não encontrado.');
  const { name, email, phone, password, active } = req.body;
  if (name) c.name = name;
  if (email !== undefined) c.email = email.toLowerCase();
  if (phone !== undefined) c.phone = phone;
  if (password) c.passwordHash = hashPassword(password);
  if (active !== undefined) c.active = !!active;

  let sub = db.subscriptions.find((s) => s.clientId === c.id && s.status !== 'canceled');
  if (req.body.subscription) {
    const b = req.body.subscription;
    if (!sub) {
      const plan = validateSub(b);
      sub = { id: id(), clientId: c.id, planId: plan.id, price: plan.price, weekday: Number(b.weekday), time: b.time,
        barberId: b.barberId || null, defaultServiceId: b.defaultServiceId || null, startDate: isDate(b.startDate) ? b.startDate : today(), endDate: null, status: 'active' };
      db.subscriptions.push(sub);
    } else {
      const weekdayChanged = b.weekday !== undefined && Number(b.weekday) !== Number(sub.weekday);
      const timeChanged = b.time && b.time !== sub.time;
      if (b.planId) {
        const plan = db.plans.find((p) => p.id === b.planId);
        if (!plan) throw fail(400, 'Plano inválido.');
        if (b.planId !== sub.planId && (b.price === undefined || b.price === '')) sub.price = plan.price;
        sub.planId = b.planId;
      }
      if (b.price !== undefined && b.price !== '') sub.price = Number(b.price);
      if (b.weekday !== undefined) sub.weekday = Number(b.weekday);
      if (b.time) { if (!isTime(b.time)) throw fail(400, 'Horário inválido.'); sub.time = b.time; }
      if (b.barberId !== undefined) sub.barberId = b.barberId || null;
      if (b.defaultServiceId !== undefined) sub.defaultServiceId = b.defaultServiceId || null;
      if (b.status && ['active', 'paused', 'canceled'].includes(b.status)) {
        sub.status = b.status;
        if (b.status === 'canceled') {
          sub.endDate = today();
          // remove cortes futuros ainda não realizados
          db.appointments = db.appointments.filter((a) => !(a.subscriptionId === sub.id && a.status === 'scheduled' && a.date > today()));
        }
        if (b.status === 'paused') {
          db.appointments = db.appointments.filter((a) => !(a.subscriptionId === sub.id && a.status === 'scheduled' && a.date >= today()));
        }
      }
      if (weekdayChanged || timeChanged) applyWeekdayChange(sub);
    }
  }
  save();
  res.json(clientView(c));
}));

app.get('/api/clients/:id/month', STAFF, wrap((req, res) => {
  res.json(clientMonth(req.params.id, monthQ(req)));
}));

// ---------- agendamentos ----------
app.get('/api/appointments', STAFF, wrap((req, res) => {
  const db = load();
  const from = isDate(req.query.from) ? req.query.from : today();
  const to = isDate(req.query.to) ? req.query.to : from;
  ensureRange(from, to);
  let list = db.appointments.filter((a) => a.date >= from && a.date <= to);
  if (req.query.barberId) list = list.filter((a) => a.barberId === req.query.barberId);
  list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  res.json(list.map(decorateAppointment));
}));

app.put('/api/appointments/:id', STAFF, wrap(async (req, res) => {
  const db = load();
  const a = db.appointments.find((x) => x.id === req.params.id);
  if (!a) throw fail(404, 'Agendamento não encontrado.');
  const { date, time, serviceId, barberId, notes } = req.body;
  let moved = false;
  if ((date && date !== a.date) || (time && time !== a.time)) {
    if (req.user.role !== 'admin') throw fail(403, 'Apenas o administrador pode realocar o dia do cliente.');
    if (date && !isDate(date)) throw fail(400, 'Data inválida.');
    if (time && !isTime(time)) throw fail(400, 'Horário inválido.');
    relocate(a, date || a.date, time || a.time);
    moved = true;
  }
  if (serviceId !== undefined) a.serviceId = serviceId || null;
  if (barberId !== undefined) a.barberId = barberId || null;
  if (notes !== undefined) a.notes = String(notes);
  save();
  if (moved) {
    const d = parseISO(a.date);
    sendToUser(a.clientId, {
      title: 'Seu corte foi remarcado 📅',
      body: `Novo horário: ${WEEKDAYS[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} às ${a.time}.`,
      url: '/',
    }).catch(() => {});
  }
  res.json(decorateAppointment(a));
}));

app.post('/api/appointments/:id/status', STAFF, wrap((req, res) => {
  const db = load();
  const a = db.appointments.find((x) => x.id === req.params.id);
  if (!a) throw fail(404, 'Agendamento não encontrado.');
  const { status, serviceId, products, notes } = req.body;
  if (!['scheduled', 'done', 'missed'].includes(status)) throw fail(400, 'Status inválido.');
  if (status === 'done' && a.date > today()) throw fail(400, 'Não é possível concluir um corte em data futura. Realoque para hoje primeiro.');
  if (status === 'done' && !(serviceId || a.serviceId)) throw fail(400, 'Escolha o serviço realizado.');
  a.status = status;
  if (serviceId !== undefined) a.serviceId = serviceId || null;
  if (notes !== undefined) a.notes = String(notes);
  if (Array.isArray(products)) {
    // devolve estoque anterior e baixa o novo
    for (const p of a.products || []) {
      const prod = db.products.find((x) => x.id === p.productId);
      if (prod) prod.stock = Number(prod.stock || 0) + p.qty;
    }
    a.products = products
      .filter((p) => p.productId && Number(p.qty) > 0)
      .map((p) => {
        const prod = db.products.find((x) => x.id === p.productId);
        if (prod) prod.stock = Number(prod.stock || 0) - Number(p.qty);
        return { productId: p.productId, name: prod?.name || '', qty: Number(p.qty), price: Number(prod?.price || 0) };
      });
  }
  a.completedAt = status === 'done' ? new Date().toISOString() : null;
  a.completedBy = status === 'done' ? req.user.id : null;
  if (!a.barberId && status === 'done' && req.user.role === 'collaborator') a.barberId = req.user.id;
  save();
  res.json(decorateAppointment(a));
}));

// ---------- pagamentos ----------
app.get('/api/payments', ADMIN, wrap((req, res) => {
  const db = load();
  const month = monthQ(req);
  ensurePayments(month);
  res.json(db.payments.filter((p) => p.month === month).map((p) => ({ ...p, clientName: db.users.find((u) => u.id === p.clientId)?.name || '—' })));
}));
app.post('/api/payments/:id', ADMIN, wrap((req, res) => {
  const db = load();
  const p = db.payments.find((x) => x.id === req.params.id);
  if (!p) throw fail(404, 'Cobrança não encontrada.');
  const { status, method, amount } = req.body;
  if (status === 'paid') { p.status = 'paid'; p.paidAt = new Date().toISOString(); p.method = method || 'pix'; }
  if (status === 'pending') { p.status = 'pending'; p.paidAt = null; p.method = null; }
  if (amount !== undefined) p.amount = Number(amount);
  save();
  res.json(p);
}));

// ---------- dashboard e relatórios ----------
app.get('/api/dashboard', ADMIN, wrap((req, res) => res.json(dashboard(monthQ(req)))));
app.get('/api/reports', ADMIN, wrap((req, res) => res.json(monthReport(monthQ(req)))));

// ---------- área do cliente ----------
app.get('/api/me/overview', auth('client'), wrap((req, res) => {
  const month = monthQ(req);
  const db = load();
  const history = db.appointments
    .filter((a) => a.clientId === req.user.id && a.status === 'done')
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 12)
    .map(decorateAppointment);
  res.json({ client: clientView(req.user), ...clientMonth(req.user.id, month), history, settings: db.settings });
}));

// ---------- push ----------
app.get('/api/push/key', (req, res) => res.json({ publicKey: publicKey() }));
app.post('/api/push/subscribe', ANY, wrap((req, res) => {
  const db = load();
  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys) throw fail(400, 'Inscrição inválida.');
  db.pushSubscriptions = db.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
  db.pushSubscriptions.push({ id: id(), userId: req.user.id, endpoint, keys, createdAt: new Date().toISOString() });
  save();
  res.json({ ok: true });
}));
app.post('/api/push/unsubscribe', ANY, wrap((req, res) => {
  const db = load();
  db.pushSubscriptions = db.pushSubscriptions.filter((s) => s.endpoint !== req.body?.endpoint);
  save();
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
app.post('/api/push/run', ADMIN, wrap(async (req, res) => { await runReminders(); res.json({ ok: true }); }));

// ---------- erros ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));
app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Erro interno no servidor.' });
});

// ---------- produção: serve o build do front ----------
const dist = path.join(__dirname, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`API Barbearia Mesquita rodando em http://localhost:${PORT}`);
  startScheduler();
});
