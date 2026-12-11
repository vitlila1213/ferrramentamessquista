// Web Push (VAPID) + lembretes de corte.
import webpush from 'web-push';
import { q, one } from './db.js';
import { today, addDays, parseISO, WEEKDAYS, pad, ensureAppointments, dueList } from './logic.js';

let keys = null;

/** Chaves VAPID: variáveis de ambiente ou geradas uma vez e guardadas no banco. */
async function ensureKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    let s = await one('select vapid_public, vapid_private from settings where id = 1');
    if (!s?.vapidPublic) {
      const k = webpush.generateVAPIDKeys();
      // só grava se ainda estiver vazio (evita corrida entre instâncias)
      await q('update settings set vapid_public = $1, vapid_private = $2 where id = 1 and vapid_public is null', [k.publicKey, k.privateKey]);
      s = await one('select vapid_public, vapid_private from settings where id = 1');
    }
    keys = { publicKey: s.vapidPublic, privateKey: s.vapidPrivate };
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contato@barbeariamesquita.com.br', keys.publicKey, keys.privateKey);
  return keys;
}

export async function publicKey() {
  return (await ensureKeys()).publicKey;
}

export async function sendToUser(userId, payload) {
  await ensureKeys();
  const subs = await q('select * from push_subscriptions where user_id = $1', [userId]);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload));
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) {
        await q('delete from push_subscriptions where id = $1', [s.id]);
      } else {
        console.warn('[push] falha ao enviar:', e.statusCode || e.message);
      }
    }
  }
  return sent;
}

const fmtDate = (s) => {
  const d = parseISO(s);
  return `${WEEKDAYS[d.getDay()].toLowerCase()}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};

/** Lembrete 1 dia antes e no dia do corte. Idempotente: pode rodar a cada hora/minuto. */
export async function runReminders() {
  const now = new Date();
  const hour = now.getHours();
  const nowHM = `${pad(hour)}:${pad(now.getMinutes())}`;
  const t = today();
  const tomorrow = addDays(t, 1);
  await ensureAppointments(t, tomorrow);
  const s = await one('select shop_name, reminder_eve_hour, reminder_day_hour from settings where id = 1');
  const shop = s?.shopName || 'Barbearia Mesquita';
  let sent = 0;

  if (hour >= (s?.reminderEveHour ?? 19)) {
    // marca antes de enviar para nunca duplicar
    const eve = await q(
      `update appointments set notified_eve = now()
        where date = $1 and status = 'scheduled' and notified_eve is null
          and exists (select 1 from push_subscriptions p where p.user_id = appointments.client_id)
        returning id, client_id, date, time, guest_name`,
      [tomorrow]
    );
    for (const a of eve) {
      sent += await sendToUser(a.clientId, {
        title: a.guestName ? `Amanhã é o corte de ${a.guestName} ✂️` : 'Amanhã é dia de corte! ✂️',
        body: `${a.guestName ? 'O' : 'Seu'} horário na ${shop} é amanhã (${fmtDate(a.date)}) às ${a.time}.`,
        url: '/',
        tag: `eve-${a.id}`,
      });
    }
  }

  if (hour >= (s?.reminderDayHour ?? 8)) {
    const day = await q(
      `update appointments set notified_day = now()
        where date = $1 and status = 'scheduled' and notified_day is null and time > $2
          and exists (select 1 from push_subscriptions p where p.user_id = appointments.client_id)
        returning id, client_id, date, time, guest_name`,
      [t, nowHM]
    );
    for (const a of day) {
      sent += await sendToUser(a.clientId, {
        title: a.guestName ? `Hoje é o corte de ${a.guestName} 💈` : 'Hoje é dia de corte! 💈',
        body: `Te esperamos hoje às ${a.time} na ${shop}.`,
        url: '/',
        tag: `day-${a.id}`,
      });
    }
  }
  // Renovação: avisa o cliente 3 dias antes e no dia do vencimento da mensalidade
  if (hour >= (s?.reminderDayHour ?? 8)) {
    const { upcoming } = await dueList(3);
    for (const d of upcoming) {
      if (d.daysLeft !== 3 && d.daysLeft !== 0) continue;
      const fresh = await q(
        'insert into notification_log (key) values ($1) on conflict do nothing returning key',
        [`due${d.daysLeft}-${d.clientId}-${d.month}-${d.packageNo || 0}`]
      );
      if (!fresh.length) continue;
      sent += await sendToUser(d.clientId, {
        title: d.daysLeft === 0 ? 'Sua assinatura vence hoje 💈' : 'Sua assinatura vence em 3 dias ✂️',
        body: `Renove o ${d.planName || 'seu plano'} na ${shop} (vencimento ${fmtDate(d.dueDate)}) e garanta seus cortes da semana.`,
        url: '/',
        tag: `due-${d.clientId}-${d.month}`,
      });
    }
  }
  return { sent };
}
