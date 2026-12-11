// Cria/atualiza as tabelas no Supabase e, se o banco estiver vazio, cria os dados iniciais.
//   npm run db:setup            -> tabelas + dados de demonstração se vazio
//   npm run db:setup -- --reset -> APAGA tudo e recria (cuidado!)
//   npm run db:setup -- --empty -> tabelas + só o administrador (sem dados de demonstração)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rawQuery, one, closeDb } from './db.js';
import { seedDemo, seedAdminOnly } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

async function main() {
  if (args.includes('--reset')) {
    console.log('Apagando tabelas…');
    await rawQuery(`
      drop view if exists appointment_view;
      drop table if exists push_subscriptions, payments, appointment_products, appointment_extras, notification_log, appointments, subscriptions,
        products, services, plans, sessions, users, settings cascade;`);
  }
  const schema = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8');
  await rawQuery(schema);
  console.log('Tabelas criadas/atualizadas ✔');

  const { n } = await one('select count(*)::int as n from users');
  if (n === 0) {
    if (args.includes('--empty')) await seedAdminOnly();
    else await seedDemo();
  } else {
    console.log(`Banco já tem ${n} usuários — dados mantidos.`);
  }
}

main()
  .catch((e) => {
    console.error('Erro:', e.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
