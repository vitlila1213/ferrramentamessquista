// Conexão com o Postgres do Supabase (connection string em DATABASE_URL).
import crypto from 'node:crypto';
import pg from 'pg';

// Toda a lógica de datas usa o fuso de Brasília (a Vercel roda em UTC).
process.env.TZ = process.env.APP_TZ || 'America/Sao_Paulo';

// date -> 'YYYY-MM-DD' (string), numeric -> number, bigint -> number
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

let pool;
function getPool() {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL não configurada (veja .env.example).');
    const local = /localhost|127\.0\.0\.1/.test(connectionString);
    pool = new pg.Pool({
      connectionString,
      ssl: local ? false : { rejectUnauthorized: false },
      max: Number(process.env.DB_POOL_MAX || 3),
      idleTimeoutMillis: 10000,
    });
    pool.on('error', (e) => console.error('[db]', e.message));
  }
  return pool;
}

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const camelRow = (r) => {
  const o = {};
  for (const k in r) o[camel(k)] = r[k];
  return o;
};

/** Executa SQL e devolve as linhas com chaves em camelCase. */
export async function q(sql, params = [], client) {
  const res = await (client || getPool()).query(sql, params);
  return res.rows.map(camelRow);
}
export async function one(sql, params = [], client) {
  return (await q(sql, params, client))[0] || null;
}

/** Transação: fn recebe o client. */
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const r = await fn(client);
    await client.query('commit');
    return r;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function rawQuery(sql) {
  return getPool().query(sql);
}
export async function closeDb() {
  if (pool) await pool.end();
  pool = null;
}

// Senhas são salvas sem espaços nas pontas (teclado do celular costuma acrescentar um no fim).
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password).trim(), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function matches(password, salt, hash) {
  const test = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}
export function checkPassword(password, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const raw = String(password ?? '');
  // aceita com ou sem espaços nas pontas (contas antigas podem ter sido salvas com espaço)
  return (
    matches(raw, salt, hash) ||
    (raw.trim() !== raw && matches(raw.trim(), salt, hash)) ||
    matches(`${raw.trim()} `, salt, hash) // conta antiga salva com espaço no fim
  );
}
