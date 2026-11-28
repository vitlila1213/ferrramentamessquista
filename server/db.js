// Banco de dados local em arquivo JSON.
// Toda a leitura/escrita passa por este módulo, para que depois seja simples
// trocar pela implementação Supabase (ver supabase/schema.sql).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const EMPTY = () => ({
  settings: {
    shopName: 'Barbearia Mesquita',
    reminderEveHour: 19, // aviso no dia anterior (hora)
    reminderDayHour: 8, // aviso no dia do corte (hora)
  },
  users: [], // {id, name, email, phone, role: admin|collaborator|client, passwordHash, active, createdAt}
  plans: [], // {id, name, price, description, active}
  services: [], // {id, name, price, duration, active}
  products: [], // {id, name, price, stock, active}
  subscriptions: [], // {id, clientId, planId, price, weekday, time, barberId, startDate, endDate, status}
  appointments: [], // {id, clientId, subscriptionId, date, time, weekKey, serviceId, barberId, status, products:[{productId,qty,price}], notes, notified:{eve,day}}
  payments: [], // {id, clientId, subscriptionId, month, amount, status: pending|paid, paidAt, method}
  sessions: [], // {token, userId, createdAt}
  pushSubscriptions: [], // {id, userId, endpoint, keys, createdAt}
});

let db = null;

export function load() {
  if (db) return db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    db = { ...EMPTY(), ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) };
  } else {
    db = EMPTY();
  }
  return db;
}

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 50);
}
export function flush() {
  if (!db) return;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
export function reset() {
  db = EMPTY();
  flush();
  return db;
}

export const id = () => crypto.randomUUID();

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
export function checkPassword(password, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
}
