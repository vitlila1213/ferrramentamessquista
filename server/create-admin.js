// Cria (ou atualiza a senha de) um usuário administrador.
// Uso: scripts/create-admin.ps1 (pede os dados no terminal; a senha fica oculta).
import { one, closeDb, hashPassword } from './db.js';

const name = (process.env.ADMIN_NAME || 'Administrador').trim();
const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const password = (process.env.ADMIN_PASSWORD || '').trim();

async function main() {
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('E-mail inválido.');
  if (password.length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
  const existing = await one('select id, role from users where lower(email) = $1', [email]);
  if (existing && existing.role !== 'admin') {
    throw new Error(`Este e-mail já é de um ${existing.role === 'client' ? 'cliente' : 'colaborador'}. Use outro e-mail para o acesso de admin.`);
  }
  if (existing) {
    await one('update users set password_hash = $2, name = $3, active = true where id = $1 returning id', [existing.id, hashPassword(password), name]);
    console.log(`Senha do administrador ${email} atualizada ✔`);
  } else {
    await one(
      `insert into users (name, email, phone, role, password_hash) values ($1, $2, '', 'admin', $3) returning id`,
      [name, email, hashPassword(password)]
    );
    console.log(`Administrador ${email} criado ✔`);
  }
}

main()
  .catch((e) => { console.error('Erro:', e.message); process.exitCode = 1; })
  .finally(closeDb);
