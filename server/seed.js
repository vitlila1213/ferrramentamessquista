// Dados iniciais. Usado por server/setup.js.
import { q, one, hashPassword } from './db.js';
import { today, currentMonth, shiftMonth, ensureAppointments, ensurePayments, monthFirst, monthLast } from './logic.js';

// Credenciais de demonstração — troque as senhas depois do primeiro acesso.
export const DEMO = {
  admin: { email: 'admin@mesquita.com', password: 'admin123' },
  collaborator: { email: 'joao@mesquita.com', password: 'barbeiro123' },
  client: { email: 'carlos@email.com', password: '1234' },
};

const user = (name, email, phone, role, password) =>
  one(
    'insert into users (name, email, phone, role, password_hash) values ($1, $2, $3, $4, $5) returning id',
    [name, email, phone, role, hashPassword(password)]
  ).then((r) => r.id);

async function insertMany(table, cols, rows) {
  const out = [];
  for (const r of rows) {
    out.push(await one(
      `insert into ${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`,
      cols.map((c) => r[c])
    ));
  }
  return out;
}

export async function seedAdminOnly() {
  await user('Mesquita (Admin)', DEMO.admin.email, '', 'admin', DEMO.admin.password);
  console.log(`Administrador criado: ${DEMO.admin.email}`);
}

export async function seedDemo() {
  let r = 7;
  const rand = () => (r = (r * 9301 + 49297) % 233280) / 233280;

  await user('Mesquita (Admin)', DEMO.admin.email, '(31) 99999-0000', 'admin', DEMO.admin.password);
  const joao = await user('João Barbeiro', DEMO.collaborator.email, '(31) 98888-1111', 'collaborator', DEMO.collaborator.password);
  const pedro = await user('Pedro Navalha', 'pedro@mesquita.com', '(31) 98888-2222', 'collaborator', 'barbeiro123');

  const plans = await insertMany('plans', ['name', 'price', 'description'], [
    { name: 'Plano Corte', price: 99.9, description: '1 corte por semana' },
    { name: 'Corte + Barba', price: 149.9, description: '1 corte + barba por semana' },
    { name: 'Premium', price: 199.9, description: 'Corte, barba e sobrancelha toda semana' },
  ]);
  const services = await insertMany('services', ['name', 'price', 'duration'], [
    { name: 'Corte social', price: 40, duration: 30 },
    { name: 'Corte degradê', price: 45, duration: 40 },
    { name: 'Barba', price: 35, duration: 30 },
    { name: 'Corte + Barba', price: 70, duration: 60 },
    { name: 'Sobrancelha', price: 15, duration: 10 },
    { name: 'Pigmentação', price: 30, duration: 20 },
  ]);
  const products = await insertMany('products', ['name', 'price', 'stock'], [
    { name: 'Pomada modeladora', price: 45, stock: 20 },
    { name: 'Óleo para barba', price: 39, stock: 15 },
    { name: 'Shampoo anticaspa', price: 35, stock: 12 },
    { name: 'Balm pós-barba', price: 42, stock: 10 },
  ]);

  const start = monthFirst(shiftMonth(currentMonth(), -2));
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
    const id = await user(name, email, phone, 'client', '1234');
    await q(
      `insert into subscriptions (client_id, plan_id, price, weekday, time, barber_id, default_service_id, start_date)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, plans[planIdx].id, plans[planIdx].price, weekday, time, barber, services[svc].id, start]
    );
  }

  const t = today();
  await ensureAppointments(start, monthLast(shiftMonth(currentMonth(), 1)));
  for (let i = -2; i <= 0; i++) await ensurePayments(shiftMonth(currentMonth(), i));

  const past = await q(`select id from appointments where date < $1 order by date, time`, [t]);
  for (const a of past) {
    const done = rand() < 0.88;
    await q(`update appointments set status = $2, completed_at = case when $3 then now() end where id = $1`, [a.id, done ? 'done' : 'missed', done]);
    if (done && rand() < 0.2) {
      const p = products[Math.floor(rand() * products.length)];
      await q('insert into appointment_products (appointment_id, product_id, name, qty, price) values ($1, $2, $3, 1, $4)', [a.id, p.id, p.name, p.price]);
    }
  }
  const pays = await q('select id, month from payments');
  for (const p of pays) {
    if (p.month !== currentMonth() || rand() < 0.7) {
      await q(`update payments set status = 'paid', paid_at = $2, method = $3 where id = $1`,
        [p.id, `${p.month}-05T12:00:00-03:00`, rand() < 0.7 ? 'pix' : 'cartão']);
    }
  }
  console.log('Dados de demonstração criados ✔');
}
