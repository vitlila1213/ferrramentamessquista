// Dados de demonstração. Executa automaticamente se o banco estiver vazio.
// Para recriar do zero:  npm run seed
import { pathToFileURL } from 'node:url';
import { load, reset, flush, id, hashPassword } from './db.js';
import { today, currentMonth, shiftMonth, ensureAppointments, ensurePayments } from './logic.js';

// Credenciais de demonstração (somente ambiente local)
export const DEMO = {
  admin: { email: 'admin@mesquita.com', password: 'admin123' },
  collaborator: { email: 'joao@mesquita.com', password: 'barbeiro123' },
  client: { email: 'carlos@email.com', password: '1234' },
};

export function seed() {
  const db = reset();
  const now = new Date().toISOString();
  let r = 7;
  const rand = () => ((r = (r * 9301 + 49297) % 233280) / 233280);

  const user = (name, email, phone, role, password) => {
    const u = { id: id(), name, email, phone, role, passwordHash: hashPassword(password), active: true, createdAt: now };
    db.users.push(u);
    return u;
  };

  user('Mesquita (Admin)', DEMO.admin.email, '(31) 99999-0000', 'admin', DEMO.admin.password);
  const joao = user('João Barbeiro', DEMO.collaborator.email, '(31) 98888-1111', 'collaborator', DEMO.collaborator.password);
  const pedro = user('Pedro Navalha', 'pedro@mesquita.com', '(31) 98888-2222', 'collaborator', 'barbeiro123');

  const plans = [
    { id: id(), name: 'Plano Corte', price: 99.9, description: '1 corte por semana', active: true },
    { id: id(), name: 'Corte + Barba', price: 149.9, description: '1 corte + barba por semana', active: true },
    { id: id(), name: 'Premium', price: 199.9, description: 'Corte, barba e sobrancelha toda semana', active: true },
  ];
  db.plans.push(...plans);

  const services = [
    { name: 'Corte social', price: 40, duration: 30 },
    { name: 'Corte degradê', price: 45, duration: 40 },
    { name: 'Barba', price: 35, duration: 30 },
    { name: 'Corte + Barba', price: 70, duration: 60 },
    { name: 'Sobrancelha', price: 15, duration: 10 },
    { name: 'Pigmentação', price: 30, duration: 20 },
  ].map((s) => ({ id: id(), active: true, ...s }));
  db.services.push(...services);

  db.products.push(
    ...[
      { name: 'Pomada modeladora', price: 45, stock: 20 },
      { name: 'Óleo para barba', price: 39, stock: 15 },
      { name: 'Shampoo anticaspa', price: 35, stock: 12 },
      { name: 'Balm pós-barba', price: 42, stock: 10 },
    ].map((p) => ({ id: id(), active: true, ...p }))
  );

  const start = `${shiftMonth(currentMonth(), -2)}-01`;
  const clients = [
    ['Carlos Andrade', DEMO.client.email, '(31) 97777-0001', 0, 1, '09:00', joao, 0],
    ['Rafael Souza', 'rafael@email.com', '(31) 97777-0002', 1, 2, '10:30', joao, 3],
    ['Lucas Pereira', 'lucas@email.com', '(31) 97777-0003', 0, 3, '18:00', pedro, 1],
    ['Marcos Lima', 'marcos@email.com', '(31) 97777-0004', 2, 4, '14:00', pedro, 3],
    ['Bruno Costa', 'bruno@email.com', '(31) 97777-0005', 1, 5, '11:00', joao, 3],
    ['Felipe Rocha', 'felipe@email.com', '(31) 97777-0006', 0, 6, '09:30', pedro, 1],
    ['Diego Martins', 'diego@email.com', '(31) 97777-0007', 2, 2, '16:00', joao, 3],
    ['Thiago Alves', 'thiago@email.com', '(31) 97777-0008', 0, 5, '19:00', pedro, 0],
  ];
  for (const [name, email, phone, planIdx, weekday, time, barber, svc] of clients) {
    const c = user(name, email, phone, 'client', '1234');
    db.subscriptions.push({
      id: id(), clientId: c.id, planId: plans[planIdx].id, price: plans[planIdx].price, weekday, time,
      barberId: barber.id, defaultServiceId: services[svc].id, startDate: start, endDate: null, status: 'active',
    });
  }

  const t = today();
  for (let i = -2; i <= 0; i++) {
    const m = shiftMonth(currentMonth(), i);
    ensureAppointments(m);
    ensurePayments(m);
  }
  ensureAppointments(shiftMonth(currentMonth(), 1));
  for (const a of db.appointments) {
    if (a.date >= t) continue;
    a.status = rand() < 0.88 ? 'done' : 'missed';
    if (a.status === 'done' && rand() < 0.2) {
      const p = db.products[Math.floor(rand() * db.products.length)];
      a.products = [{ productId: p.id, name: p.name, qty: 1, price: p.price }];
    }
  }
  for (const p of db.payments) {
    const isCurrent = p.month === currentMonth();
    if (!isCurrent || rand() < 0.7) {
      p.status = 'paid';
      p.paidAt = `${p.month}-05T12:00:00.000Z`;
      p.method = rand() < 0.7 ? 'pix' : 'cartão';
    }
  }
  flush();
  console.log('Banco de demonstração criado.');
}

export function seedIfEmpty() {
  const db = load();
  if (!db.users.length) seed();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--reset')) seed();
  else seedIfEmpty();
}
