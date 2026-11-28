// Web Push (VAPID) + agendador de lembretes.
import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import { load, save, DATA_DIR } from './db.js';
import { today, addDays, parseISO, WEEKDAYS, ensureAppointments, currentMonth, shiftMonth } from './logic.js';

const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
let keys;

export function initPush() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else if (fs.existsSync(VAPID_FILE)) {
    keys = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
  } else {
    keys = webpush.generateVAPIDKeys();
    fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2));
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contato@barbeariamesquita.local', keys.publicKey, keys.privateKey);
}

export const publicKey = () => keys.publicKey;

export async function sendToUser(userId, payload) {
  const db = load();
  const subs = db.pushSubscriptions.filter((s) => s.userId === userId);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload));
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        db.pushSubscriptions = db.pushSubscriptions.filter((x) => x.id !== s.id);
        save();
      } else {
        console.warn('[push] falha ao enviar:', e.statusCode || e.message);
      }
    }
  }
  return sent;
}

const fmtDate = (s) => {
  const d = parseISO(s);
  return `${WEEKDAYS[d.getDay()].toLowerCase()}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Roda a cada minuto: lembrete 1 dia antes e no dia do corte. */
export async function runReminders() {
  const db = load();
  const now = new Date();
  const hour = now.getHours();
  const t = today();
  const tomorrow = addDays(t, 1);
  ensureAppointments(currentMonth());
  ensureAppointments(shiftMonth(currentMonth(), 1));
  const { reminderEveHour = 19, reminderDayHour = 8, shopName = 'Barbearia Mesquita' } = db.settings;

  for (const a of db.appointments) {
    if (a.status !== 'scheduled') continue;
    a.notified = a.notified || {};
    if (a.date === tomorrow && hour >= reminderEveHour && !a.notified.eve) {
      a.notified.eve = new Date().toISOString();
      save();
      await sendToUser(a.clientId, {
        title: 'Amanhã é dia de corte! ✂️',
        body: `Seu horário na ${shopName} é amanhã (${fmtDate(a.date)}) às ${a.time}.`,
        url: '/',
        tag: `eve-${a.id}`,
      });
    }
    const nowHM = `${String(hour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (a.date === t && hour >= reminderDayHour && nowHM < a.time && !a.notified.day) {
      a.notified.day = new Date().toISOString();
      save();
      await sendToUser(a.clientId, {
        title: 'Hoje é dia de corte! 💈',
        body: `Te esperamos hoje às ${a.time} na ${shopName}.`,
        url: '/',
        tag: `day-${a.id}`,
      });
    }
  }
}

export function startScheduler() {
  const tick = () => runReminders().catch((e) => console.error('[push] agendador:', e));
  setTimeout(tick, 3000);
  setInterval(tick, 60 * 1000);
}
