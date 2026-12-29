// Regras de negócio da assinatura: 1 corte por semana (segunda a domingo).
import { q, one, tx } from './db.js';

// ---------- datas (horário local de Brasília, formato YYYY-MM-DD) ----------
export const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseISO = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const today = () => toISO(new Date());
export const addDays = (s, n) => {
  const d = parseISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const currentMonth = () => today().slice(0, 7);
export const weekday = (s) => parseISO(s).getDay(); // 0=dom ... 6=sáb
/** Segunda-feira da semana da data (chave da semana). */
export const weekKey = (s) => {
  const wd = weekday(s);
  return addDays(s, wd === 0 ? -6 : 1 - wd);
};
export const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};
export const monthFirst = (m) => `${m}-01`;
export const monthLast = (m) => `${m}-${pad(daysInMonth(m))}`;
export const shiftMonth = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- geração automática ----------
/**
 * Garante 1 agendamento por semana para cada assinatura ativa nos dias do intervalo.
 * O 1º corte cai na própria data de início (dia em que o combo começou); depois, no dia fixo.
 */
export async function ensureAppointments(from, to, client, subId = null) {
  await q(
    `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id)
     select s.client_id, s.id, d::date, s.time, date_trunc('week', d)::date, s.default_service_id, s.barber_id
       from subscriptions s
       cross join generate_series($1::date, $2::date, interval '1 day') d
      where s.status <> 'paused'
        and s.billing_mode <> 'package'
        and not exists (select 1 from users du where du.id = s.client_id and du.deleted_at is not null) -- cadastro apagado: nada novo
        and (
          d::date = s.start_date
          or (extract(dow from d) = s.weekday and date_trunc('week', d) <> date_trunc('week', s.start_date::timestamp))
        )
        and d::date >= s.start_date
        and (s.end_date is null or d::date <= s.end_date)
        and ($3::uuid is null or s.id = $3)
     on conflict (subscription_id, week_key) where guest_name is null do nothing`,
    [from, to, subId],
    client
  );
  await ensurePackageCuts(client, subId);
}

/** Data do dia fixo na semana seguinte à da data (ou, se já passou, o próximo dia fixo a partir de hoje). */
function nextFixedDate(afterDate, weekdayNo) {
  const wd = Number(weekdayNo);
  let d = addDays(weekKey(afterDate), 7 + (wd === 0 ? 6 : wd - 1));
  const t = today();
  while (d < t) d = addDays(d, 7);
  return d;
}

/**
 * Pacote: agenda só os cortes dos pacotes liberados. O pacote 1 é liberado no cadastro;
 * os seguintes, quando a renovação é paga. Cortes futuros além disso saem da agenda.
 */
async function ensurePackageCuts(client, subId = null) {
  const subs = await q(
    `select * from subscriptions s where billing_mode = 'package' and status <> 'paused' and cuts_per_cycle is not null
        and not exists (select 1 from users du where du.id = s.client_id and du.deleted_at is not null)
        and ($1::uuid is null or id = $1)`,
    [subId],
    client
  );
  if (!subs.length) return;
  const t = today();
  const [cutsBySub, paid] = await Promise.all([
    cutsOf(subs, client),
    q(
      `select subscription_id, max(package_no)::int as last from payments
        where status = 'paid' and package_no > 0 and subscription_id = any($1::uuid[]) group by 1`,
      [subs.map((s) => s.id)],
      client
    ),
  ]);
  const lastPaid = new Map(paid.map((p) => [p.subscriptionId, p.last]));
  for (const s of subs) {
    const size = Number(s.cutsPerCycle);
    const released = Math.max(1, lastPaid.get(s.id) || 1);
    const allowed = size * released;
    const cuts = cutsBySub.get(s.id) || [];
    // passou do liberado: tira os cortes futuros ainda não feitos
    if (cuts.length > allowed) {
      const extra = cuts.slice(allowed).filter((c) => c.status === 'scheduled' && c.date >= t).map((c) => c.id);
      if (extra.length) await q('delete from appointments where id = any($1::uuid[])', [extra], client);
      continue;
    }
    // faltam cortes do liberado: agenda semana a semana
    let count = cuts.length;
    let last = cuts.at(-1)?.date || null;
    while (count < allowed) {
      let d;
      if (!last) d = s.startDate; // 1º corte = data de início
      else {
        d = addDays(weekKey(last), 7 + (Number(s.weekday) === 0 ? 6 : Number(s.weekday) - 1));
        // renovação paga atrasada: não cria corte no passado, começa no próximo dia fixo
        if (count >= size && d < t) d = nextFixedDate(last, s.weekday);
      }
      if (s.endDate && d > s.endDate) break;
      await q(
        `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id)
         values ($1, $2, $3, $4, $5, $6, $7) on conflict (subscription_id, week_key) where guest_name is null do nothing`,
        [s.clientId, s.id, d, s.time, weekKey(d), s.defaultServiceId, s.barberId],
        client
      );
      last = d;
      count++;
    }
  }
}

/**
 * Início no passado (cliente que já começou antes do cadastro): cria os cortes desde o início.
 * Os cortes criados com data já passada entram como realizados, porque o cliente já os fez.
 * Refaz as cobranças desde o mês de início. Devolve quantos cortes passados foram criados.
 */
export async function backfillFromStart(subId) {
  const s = await one('select * from subscriptions where id = $1', [subId]);
  if (!s) return 0;
  const t = today();
  let created = 0;
  if (s.startDate < t) {
    const before = new Set((await q('select id from appointments where subscription_id = $1', [s.id])).map((r) => r.id));
    await ensureAppointments(s.startDate, addDays(t, -1), null, s.id);
    const past = await q(`select id from appointments where subscription_id = $1 and status = 'scheduled' and date < $2::date`, [s.id, t]);
    const fresh = past.filter((a) => !before.has(a.id)).map((a) => a.id);
    if (fresh.length) await q(`update appointments set status = 'done', completed_at = now() where id = any($1::uuid[])`, [fresh]);
    created = fresh.length;
    // pacote: cortes novos mudam a numeração dos pacotes -> refaz as cobranças em aberto
    if (created && s.billingMode === 'package') {
      await q(`delete from payments where subscription_id = $1 and status = 'pending'`, [s.id]);
    }
  }
  const months = [];
  for (let m = s.startDate.slice(0, 7), i = 0; m <= currentMonth() && i < 24; i++, m = shiftMonth(m, 1)) months.push(m);
  await ensureAppointments(monthFirst(currentMonth()), monthLast(currentMonth()), null, s.id);
  await ensurePayments(months);
  return created;
}

// ---------- pacotes de cortes ----------
// Pacote de N cortes: os cortes do cliente, em ordem, a partir do início da assinatura,
// são agrupados de N em N (cortes 1–4 = pacote 1, 5–8 = pacote 2...). Faltas contam como corte.
// A renovação vence no 1º corte do pacote seguinte.
export const isPackage = (sub) => sub?.billingMode === 'package' && Number(sub?.cutsPerCycle) > 0;

/** Cortes (a partir do início) de várias assinaturas de uma vez: Map id da assinatura -> cortes em ordem. */
async function cutsOf(subs, client) {
  const rows = await q(
    `select a.id, a.subscription_id, a.date, a.time, a.status, a.week_key, a.guest_name
       from appointments a join subscriptions s on s.id = a.subscription_id
      where a.subscription_id = any($1::uuid[]) and a.date >= s.start_date and a.status <> 'transferred'
      order by a.date, a.time`,
    [subs.map((s) => s.id)],
    client
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.subscriptionId)) map.set(r.subscriptionId, []);
    map.get(r.subscriptionId).push(r);
  }
  return map;
}

/** Momento do pagamento a partir do dia escolhido: hoje (ou vazio) = agora (null); outro dia = meio-dia. */
export function paidStamp(day) {
  if (!day || day === today()) return null;
  const d = parseISO(day);
  d.setHours(12);
  return d;
}

/**
 * Muda uma cobrança: marca paga/pendente, valor, e o dia e a forma do pagamento.
 * `paidOn` (AAAA-MM-DD) vale ao marcar como paga ou para corrigir a data de uma que já está paga.
 */
export async function updatePayment(id, { status, method, amount, paidOn }, client) {
  return one(
    `update payments set
        status = coalesce($2, status),
        paid_at = case when $2 = 'pending' then null
                       when $2 = 'paid' or ($6 and status = 'paid') then coalesce($5::timestamptz, now())
                       else paid_at end,
        method = case when $2 = 'pending' then null
                      when $2 = 'paid' then coalesce($3, 'pix')
                      when status = 'paid' then coalesce($3, method)
                      else method end,
        amount = coalesce($4, amount)
      where id = $1 returning *`,
    [id, status || null, method || null, amount ?? null, paidStamp(paidOn), !!paidOn],
    client
  );
}

/**
 * Pagamento adiantado de pacotes (ex.: quem paga por semana e paga 2 semanas de uma vez).
 * Marca como pagos, em ordem, os `count` próximos pacotes ainda não pagos (o que está em aberto
 * primeiro) e libera os cortes de cada um na agenda. Devolve os pacotes pagos e até quando o cliente
 * está coberto.
 */
export async function payPackagesAhead(sub, count, method, client, paidOn) {
  if (!isPackage(sub)) throw httpError(400, 'Pagamento adiantado é só para quem paga por pacote ou por semana.');
  const n = Math.floor(Number(count));
  const paidAt = paidStamp(paidOn);
  if (!(n >= 1 && n <= 12)) throw httpError(400, 'Escolha de 1 a 12.');
  const run = (fn) => (client !== undefined ? fn(client) : tx(fn)); // client: já dentro de uma transação (null = a do pool)
  return run(async (c) => {
    await q('select id from subscriptions where id = $1 for update', [sub.id], c);
    const paidNos = [];
    for (let i = 0; i < n; i++) {
      await ensureAppointments(today(), today(), c, sub.id); // libera os cortes do que já está pago
      const packs = await packagesFor(sub, c);
      const pays = await q('select id, package_no, status from payments where subscription_id = $1 and package_no > 0', [sub.id], c);
      const payOf = (no) => pays.find((p) => Number(p.packageNo) === no);
      let target = packs.find((p) => payOf(p.no)?.status !== 'paid');
      if (!target) {
        // todos os liberados estão pagos: o próximo pacote começa no dia fixo depois do último corte
        const last = packs.at(-1);
        if (last && last.cuts.length < last.size) break; // pacote incompleto (fim da assinatura)
        const start = last ? nextFixedDate(last.end, sub.weekday) : sub.startDate;
        if (sub.endDate && start > sub.endDate) break;
        target = { no: (last?.no || 0) + 1, start, month: start.slice(0, 7) };
      }
      const existing = payOf(target.no);
      if (existing) {
        await q(`update payments set status = 'paid', paid_at = coalesce($3::timestamptz, now()), method = $2 where id = $1`, [existing.id, method, paidAt], c);
      } else {
        await q(
          `insert into payments (client_id, subscription_id, month, amount, status, paid_at, method, package_no, due_date)
           values ($1, $2, $3, $4, 'paid', coalesce($8::timestamptz, now()), $5, $6, $7)
           on conflict (subscription_id, month, package_no) do update set status = 'paid', paid_at = excluded.paid_at, method = excluded.method`,
          [sub.clientId, sub.id, target.month, sub.price, method, target.no, target.start, paidAt],
          c
        );
      }
      paidNos.push(target.no);
    }
    await ensureAppointments(today(), today(), c, sub.id);
    const packs = await packagesFor(sub, c);
    const lastPaid = packs.filter((p) => paidNos.includes(p.no)).at(-1);
    return { paid: paidNos.length, packages: paidNos, until: lastPaid?.end || null, total: Math.round(paidNos.length * Number(sub.price) * 100) / 100 };
  });
}

/** Lista os pacotes de uma assinatura com os cortes de cada um (`loaded`: cortes já carregados por cutsOf). */
export async function packagesFor(sub, client, loaded) {
  if (!isPackage(sub)) return [];
  const size = Number(sub.cutsPerCycle);
  const cuts = loaded || (await cutsOf([sub], client)).get(sub.id) || [];
  const packs = [];
  cuts.forEach((c, i) => {
    const no = Math.floor(i / size) + 1;
    if (!packs[no - 1]) packs[no - 1] = { no, size, start: c.date, cuts: [] };
    packs[no - 1].cuts.push({ ...c, pos: (i % size) + 1 });
  });
  for (const p of packs) {
    p.end = p.cuts.at(-1).date;
    p.month = p.start.slice(0, 7);
  }
  return packs;
}

/** Pacote em andamento hoje e quantos cortes já foram usados. */
export async function packageInfo(sub, packs) {
  if (!isPackage(sub)) return null;
  const list = packs || (await packagesFor(sub));
  const t = today();
  const isUsed = (c) => c.status !== 'scheduled' || c.date < t;
  // pacote atual: o primeiro que ainda tem corte por usar; se todos usados, o último
  const current = list.find((p) => p.cuts.some((c) => !isUsed(c))) || list.at(-1);
  if (!current) return { size: Number(sub.cutsPerCycle), no: 1, used: 0, cuts: [], nextRenewal: null };
  const next = list.find((p) => p.no === current.no + 1);
  const used = current.cuts.filter(isUsed).length;
  return {
    no: current.no,
    size: current.size,
    used,
    start: current.start,
    lastCut: current.cuts.length === current.size ? current.end : null,
    nextRenewal: next ? next.start : current.cuts.length === current.size ? nextFixedDate(current.end, sub.weekday) : null,
    renewed: !!next,
    cuts: current.cuts.map((c) => ({ date: c.date, status: c.status, pos: c.pos, guestName: c.guestName })),
  };
}

/** Cria as cobranças (pendentes): mensal = 1 por mês; pacote = 1 por pacote que começa no mês. */
export async function ensurePayments(months, client) {
  const list = (Array.isArray(months) ? months : [months]).filter((m) => m <= currentMonth()); // nada futuro
  if (!list.length) return;
  await q(
    `insert into payments (client_id, subscription_id, month, amount)
     select s.client_id, s.id, m, s.price
       from subscriptions s
       cross join unnest($1::text[]) m
      where s.status <> 'paused' and s.billing_mode = 'monthly'
        and not exists (select 1 from users du where du.id = s.client_id and du.deleted_at is not null)
        and s.start_date <= ((m || '-01')::date + interval '1 month' - interval '1 day')::date
        and (s.end_date is null or s.end_date >= (m || '-01')::date)
     on conflict (subscription_id, month, package_no) do nothing`,
    [list],
    client
  );
  const subs = await q(
    `select * from subscriptions s where billing_mode = 'package' and status <> 'paused' and cuts_per_cycle is not null
        and not exists (select 1 from users du where du.id = s.client_id and du.deleted_at is not null)`,
    [],
    client
  );
  if (!subs.length) return;
  const limit = addDays(today(), 7); // a renovação aparece até 7 dias antes
  const [cutsBySub, existing] = await Promise.all([
    cutsOf(subs, client),
    q('select subscription_id, package_no from payments where package_no > 0', [], client),
  ]);
  const has = new Set(existing.map((p) => `${p.subscriptionId}|${p.packageNo}`));
  for (const s of subs) {
    for (const p of await packagesFor(s, client, cutsBySub.get(s.id) || [])) {
      if (!list.includes(p.month) || p.start > limit || has.has(`${s.id}|${p.no}`)) continue;
      await q(
        `insert into payments (client_id, subscription_id, month, amount, package_no, due_date)
         values ($1, $2, $3, $4, $5, $6) on conflict (subscription_id, month, package_no) do nothing`,
        [s.clientId, s.id, p.month, s.price, p.no, p.start],
        client
      );
    }
  }
}

export async function ensureMonth(month) {
  await ensureAppointments(monthFirst(month), monthLast(month));
  await ensurePayments(month);
}

export async function ensureRange(from, to) {
  const months = [];
  for (let m = from.slice(0, 7), i = 0; m <= to.slice(0, 7) && i < 24; i++, m = shiftMonth(m, 1)) months.push(m);
  await ensureAppointments(from, to);
  await ensurePayments(months);
}

// ---------- realocação ----------
export const MAX_WEEKS_AHEAD = 8;

/** Pacote: a renovação vence no 1º corte do pacote; as cobranças em aberto acompanham quando ele muda de dia. */
async function syncPendingDue(sub, c) {
  for (const p of await packagesFor(sub, c)) {
    await q(
      `update payments set due_date = $3::date, month = $4
        where subscription_id = $1 and package_no = $2 and status = 'pending' and due_date is distinct from $3::date`,
      [sub.id, p.no, p.start, p.month],
      c
    );
  }
}

/**
 * Cliente avisou que não vem na semana: passa o corte para outra semana, sem contar falta.
 * - Pacote: o corte muda de semana e os seguintes andam para a frente só o necessário
 *   (continua 1 por semana e ele não perde nenhum). O vencimento das cobranças em aberto acompanha.
 * - Mensal: as semanas até a volta ficam sem corte ('transferred', não é falta) e o corte da semana
 *   escolhida passa para o dia e horário combinados. Escolher uma semana pulada traz o corte dela de volta.
 * Devolve o id do corte que ficou na nova data.
 * `client`: conexão já dentro de uma transação (null = a do pool); sem ele, abre uma transação.
 */
export async function moveCutToWeek(appt, date, time, client) {
  const t = today();
  const from = appt.weekKey;
  const to = weekKey(date);
  if (appt.guestName) throw httpError(400, 'O corte de convidado só pode mudar de dia dentro da mesma semana.');
  if (date < t) throw httpError(400, 'Escolha uma data de hoje em diante.');
  if (to > addDays(weekKey(appt.date > t ? appt.date : t), MAX_WEEKS_AHEAD * 7)) {
    throw httpError(400, `Dá para passar o corte para até ${MAX_WEEKS_AHEAD} semanas à frente.`);
  }
  const taken = () => httpError(400, 'O cliente já tem corte nessa semana. Escolha outra semana.');
  const run = (fn) => (client !== undefined ? fn(client) : tx(fn));
  return run(async (c) => {
    const sub = await one('select * from subscriptions where id = $1 for update', [appt.subscriptionId], c);
    if (sub?.status !== 'active') throw httpError(400, 'A assinatura deste cliente não está ativa.');
    if (sub.endDate && date > sub.endDate) throw httpError(400, 'A assinatura termina antes dessa data.');
    // mensal: garante que o corte da semana escolhida já existe na agenda
    if (!isPackage(sub)) await ensureAppointments(to, addDays(to, 6), c, sub.id);
    const rows = await q(
      `select a.id, a.date, a.week_key, a.status,
              exists (select 1 from appointments g where g.replaces_id = a.id) as traded
         from appointments a
        where a.subscription_id = $1 and a.guest_name is null and a.week_key >= $2::date
        order by a.week_key`,
      [sub.id, from < to ? from : to],
      c
    );
    if (rows.find((r) => r.id === appt.id)?.status !== 'scheduled') {
      throw httpError(400, 'Só dá para passar para outra semana um corte que ainda não foi realizado. Reabra o corte primeiro.');
    }
    const target = rows.find((r) => r.weekKey === to);
    const place = (id, d, h) => q(
      `update appointments set date = $2::date, week_key = $3::date, time = coalesce($4, time), status = 'scheduled', notified_eve = null, notified_day = null where id = $1`,
      [id, d, weekKey(d), h],
      c
    );
    const isNext = (r) => r.status === 'scheduled' && r.date >= t; // corte que ainda vai acontecer

    if (!isPackage(sub)) {
      const skipped = target?.status === 'transferred' && !target.traded;
      if (!target || !(skipped || (to > from && isNext(target)))) throw taken();
      if (to > from) {
        const away = rows.filter((r) => r.id === appt.id || (r.weekKey > from && r.weekKey < to && isNext(r))).map((r) => r.id);
        await q(`update appointments set status = 'transferred' where id = any($1::uuid[])`, [away], c);
        // produtos e adicionais já anotados vão junto
        await q('update appointment_products set appointment_id = $2 where appointment_id = $1', [appt.id, target.id], c);
        await q('update appointment_extras set appointment_id = $2 where appointment_id = $1', [appt.id, target.id], c);
      }
      await place(target.id, date, time);
      return target.id;
    }

    const moves = [[appt.id, date, time]];
    if (to < from) {
      if (target) throw taken();
    } else {
      const next = rows.filter((r) => r.weekKey > from && isNext(r));
      const fixed = new Set(rows.filter((r) => r.id !== appt.id && !next.includes(r)).map((r) => r.weekKey));
      if (fixed.has(to)) throw taken();
      let prev = to;
      for (const r of next) {
        let wk = r.weekKey > prev ? r.weekKey : addDays(prev, 7);
        while (fixed.has(wk)) wk = addDays(wk, 7);
        if (wk !== r.weekKey) moves.push([r.id, addDays(r.date, daysBetween(r.weekKey, wk)), null]);
        prev = wk;
      }
    }
    // do último para o primeiro: nunca há dois cortes na mesma semana
    for (const m of moves.reverse()) await place(...m);
    await syncPendingDue(sub, c);
    return appt.id;
  });
}

/** Ao trocar o dia fixo / horário, move os cortes futuros ainda não realizados (na mesma semana). */
export async function applyWeekdayChange(sub, client) {
  const offset = (Number(sub.weekday) + 6) % 7; // segunda=0 ... domingo=6
  await q(
    `update appointments
        set date = week_key + $2::int, time = $3, notified_eve = null, notified_day = null
      where subscription_id = $1 and status = 'scheduled' and guest_name is null and date >= $4::date and week_key + $2::int >= $4::date`,
    [sub.id, offset, sub.time, today()],
    client
  );
}

// ---------- lançar um corte que já foi feito ----------
/**
 * Lança como realizado um corte de hoje ou de um dia que já passou, numa semana sem corte feito:
 * - a semana tem corte agendado: é ele, com o dia certo;
 * - o cliente ainda tem cortes liberados: usa um deles (o último da fila; a quantidade não muda).
 *   Ex.: pagou e cortou dia 21, mas o pagamento só foi lançado dia 28;
 * - o pacote acabou (paga depois): conta no pacote seguinte, cuja cobrança fica pendente. Os outros
 *   cortes desse pacote só entram na agenda quando ela for paga.
 * Mensal: vale para a semana em que ele tinha avisado que não vinha.
 * `client`: conexão já dentro de uma transação (null = a do pool); sem ele, abre uma transação.
 */
export async function launchCut(subId, { date, time, serviceId, barberId, userId }, client) {
  const t = today();
  if (date > t) throw httpError(400, 'Só dá para lançar um corte de hoje ou de um dia que já passou.');
  const run = (fn) => (client !== undefined ? fn(client) : tx(fn));
  return run(async (c) => {
    const sub = await one('select * from subscriptions where id = $1 for update', [subId], c);
    if (sub?.status !== 'active') throw httpError(400, 'A assinatura deste cliente não está ativa.');
    if (date < sub.startDate) throw httpError(400, 'Esse dia é antes do início do combo deste cliente.');
    const wk = weekKey(date);
    await ensureAppointments(isPackage(sub) ? t : wk, isPackage(sub) ? t : addDays(wk, 6), c, sub.id);
    const own = await q(
      `select a.id, a.date, a.week_key, a.status, exists (select 1 from appointments g where g.replaces_id = a.id) as traded
         from appointments a where a.subscription_id = $1 and a.guest_name is null order by a.date`,
      [sub.id],
      c
    );
    const inWeek = own.find((x) => x.weekKey === wk);
    if (inWeek?.traded) throw httpError(400, 'O corte dessa semana foi usado com um convidado.');
    if (inWeek && !['scheduled', 'transferred'].includes(inWeek.status)) {
      throw httpError(400, 'O cliente já tem corte lançado nessa semana. Abra o corte dela para mudar.');
    }
    const use = inWeek || (isPackage(sub) ? own.filter((x) => x.status === 'scheduled' && x.date >= t).at(-1) : null);
    if (use) {
      await q(
        `update appointments set date = $2, time = $3, week_key = $4, service_id = $5, barber_id = $6, status = 'done', completed_at = now(), completed_by = $7
          where id = $1`,
        [use.id, date, time, wk, serviceId, barberId, userId || null],
        c
      );
      if (isPackage(sub)) await syncPendingDue(sub, c);
      return { id: use.id, unpaid: false };
    }
    if (!isPackage(sub)) throw httpError(400, 'Não há corte para lançar nessa semana.');
    const last = ((await cutsOf([sub], c)).get(sub.id) || []).at(-1);
    if (last && wk <= last.weekKey) throw httpError(400, 'O pacote acabou. Escolha um dia depois da semana do último corte, ou registre o pagamento primeiro.');
    const made = await one(
      `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id, status, completed_at, completed_by)
       values ($1, $2, $3, $4, $5, $6, $7, 'done', now(), $8) returning id`,
      [sub.clientId, sub.id, date, time, wk, serviceId, barberId, userId || null],
      c
    );
    // 1º corte do pacote: a cobrança dele nasce pendente, com vencimento no dia do corte
    const pack = (await packagesFor(sub, c)).at(-1);
    if (!(await one('select 1 from payments where subscription_id = $1 and package_no = $2', [sub.id, pack.no], c))) {
      await q(
        `insert into payments (client_id, subscription_id, month, amount, package_no, due_date) values ($1, $2, $3, $4, $5, $6)`,
        [sub.clientId, sub.id, pack.month, sub.price, pack.no, pack.start],
        c
      );
    }
    return { id: made.id, unpaid: true, packageNo: pack.no, amount: Number(sub.price) };
  });
}

/**
 * Reabrir um corte lançado sem pagamento é desfazer o lançamento: apaga o corte (o estoque volta)
 * e, se era o único do pacote, a cobrança pendente. Devolve false se não for esse o caso.
 */
export async function undoUnpaidCut(appt, client) {
  if (appt.guestName || appt.status === 'scheduled') return false;
  const run = (fn) => (client !== undefined ? fn(client) : tx(fn));
  return run(async (c) => {
    const sub = await one('select * from subscriptions where id = $1 for update', [appt.subscriptionId], c);
    if (!isPackage(sub)) return false;
    const size = Number(sub.cutsPerCycle);
    const cuts = (await cutsOf([sub], c)).get(sub.id) || [];
    const { last } = await one(`select coalesce(max(package_no), 0)::int as last from payments where subscription_id = $1 and status = 'paid'`, [sub.id], c);
    if (cuts.at(-1)?.id !== appt.id || cuts.length <= size * Math.max(1, last)) return false;
    await q(
      `update products p set stock = p.stock + x.qty from (
         select product_id, sum(qty)::int as qty from appointment_products where appointment_id = $1 group by product_id) x
        where p.id = x.product_id`,
      [appt.id],
      c
    );
    await q('delete from appointments where id = $1', [appt.id], c);
    if ((cuts.length - 1) % size === 0) {
      await q(`delete from payments where subscription_id = $1 and package_no = $2 and status = 'pending'`, [sub.id, Math.ceil(cuts.length / size)], c);
    }
    return true;
  });
}

// ---------- corte com parente ou amigo ----------
/** Período atual do plano mensal: de um vencimento até a véspera do próximo. */
function monthlyPeriod(date, dueDay) {
  const m = date.slice(0, 7);
  const start = date >= dueDate(m, dueDay) ? dueDate(m, dueDay) : dueDate(shiftMonth(m, -1), dueDay);
  return { start, end: addDays(dueDate(shiftMonth(start.slice(0, 7), 1), dueDay), -1) };
}

/**
 * Saldo do cliente para usar com um convidado: cortes dele ainda não usados no pacote atual
 * (ou no período atual, se paga por mês). Cada convidado desconta um deles.
 */
export async function guestBalance(sub) {
  const t = today();
  let cuts, start, end, label;
  if (isPackage(sub)) {
    await ensureAppointments(t, t, null, sub.id);
    const packs = await packagesFor(sub);
    const open = packs.find((p) => p.cuts.some((c) => c.status === 'scheduled' && c.date >= t)) || packs.at(-1);
    cuts = open?.cuts || [];
    start = open?.start || sub.startDate;
    end = open?.end || t;
    label = `pacote ${open?.no || 1}`;
  } else {
    const period = monthlyPeriod(t, sub.dueDay);
    await ensureAppointments(t, period.end, null, sub.id);
    start = period.start > sub.startDate ? period.start : sub.startDate;
    end = period.end;
    cuts = await q(
      `select id, date, time, status, guest_name from appointments
        where subscription_id = $1 and status <> 'transferred' and date between $2::date and $3::date order by date, time`,
      [sub.id, start, end]
    );
    label = 'período atual';
  }
  const available = cuts.filter((c) => c.status === 'scheduled' && c.date >= t && !c.guestName);
  return {
    label,
    start,
    end,
    size: cuts.length,
    used: cuts.filter((c) => c.status !== 'scheduled' || c.date < t).length,
    available: available.map((c) => ({ id: c.id, date: c.date, time: c.time })),
  };
}

/** Usa um corte do saldo com um convidado: tira um corte futuro do cliente e cria o do convidado. */
export async function useGuestCut(sub, g) {
  return tx(async (c) => {
    await q('select id from subscriptions where id = $1 for update', [sub.id], c);
    const own = `id = $1 and subscription_id = $2 and status = 'scheduled' and guest_name is null and date >= $3::date`;
    const taken = await one(
      isPackage(sub)
        ? `delete from appointments where ${own} returning id, date`
        // plano mensal: guarda a semana como trocada, para ela não ser agendada de novo
        : `update appointments set status = 'transferred' where ${own} returning id, date`,
      [g.takeId, sub.id, today()],
      c
    );
    if (!taken) throw httpError(400, 'Esse corte não está mais disponível para troca. Abra de novo e escolha outro.');
    const created = await one(
      `insert into appointments (client_id, subscription_id, date, time, week_key, service_id, barber_id, status, guest_name, guest_relation, replaces_id, completed_at, completed_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $8 = 'done' then now() end, case when $8 = 'done' then $12::uuid end) returning id`,
      [sub.clientId, sub.id, g.date, g.time, weekKey(g.date), g.serviceId, g.barberId, g.status, g.guestName, g.relation, isPackage(sub) ? null : taken.id, g.userId],
      c
    );
    return { id: created.id, takenDate: taken.date };
  });
}

/** Desiste do convidado: apaga o corte dele e devolve o corte ao cliente. */
export async function undoGuestCut(appt) {
  await tx(async (c) => {
    const gone = await one(
      `delete from appointments where id = $1 and guest_name is not null and status = 'scheduled' returning replaces_id`,
      [appt.id],
      c
    );
    if (!gone) throw httpError(400, 'Só dá para desfazer um corte de convidado que ainda não foi realizado. Reabra o corte primeiro.');
    if (gone.replacesId) await q(`update appointments set status = 'scheduled' where id = $1 and status = 'transferred'`, [gone.replacesId], c);
  });
  // pacote: o corte devolvido volta para o fim da fila, no dia fixo
  await ensureAppointments(today(), today(), null, appt.subscriptionId);
}

// ---------- apagar cliente ----------
/**
 * Apaga o cadastro do cliente, mas mantém o histórico: os cortes já feitos (e os de dias que já passaram)
 * e os pagamentos recebidos continuam nos relatórios e no faturamento.
 * Sai: o cliente da lista, o login dele, os cortes de hoje em diante e as cobranças em aberto.
 * `client`: conexão já dentro de uma transação (null = a do pool); sem ele, abre uma transação.
 */
export async function deleteClient(clientId, client) {
  const run = (fn) => (client !== undefined ? fn(client) : tx(fn));
  return run(async (c) => {
    const u = await one(`select id, name from users where id = $1 and role = 'client' and deleted_at is null for update`, [clientId], c);
    if (!u) throw httpError(404, 'Cliente não encontrado.');
    const t = today();
    // devolve ao estoque os produtos dos cortes que ainda não aconteceram
    await q(
      `update products p set stock = p.stock + x.qty from (
         select ap.product_id, sum(ap.qty)::int as qty from appointment_products ap
           join appointments a on a.id = ap.appointment_id
          where a.client_id = $1 and a.status = 'scheduled' and a.date >= $2::date group by ap.product_id) x
        where p.id = x.product_id`,
      [u.id, t], c
    );
    const cuts = await q(`delete from appointments where client_id = $1 and status = 'scheduled' and date >= $2::date returning id`, [u.id, t], c);
    const pays = await q(`delete from payments where client_id = $1 and status = 'pending' returning id`, [u.id], c);
    await q(
      `update subscriptions set status = 'canceled', end_date = case when end_date is null or end_date > $2::date then $2::date else end_date end
        where client_id = $1`,
      [u.id, t], c
    );
    // e-mail liberado para outro cadastro; telefone fica para o histórico (e também fica livre, ver assertPhoneFree)
    await q(`update users set deleted_at = now(), active = false, email = '' where id = $1`, [u.id], c);
    await q('delete from sessions where user_id = $1', [u.id], c);
    await q('delete from push_subscriptions where user_id = $1', [u.id], c);
    return { name: u.name, futureCutsRemoved: cuts.length, pendingRemoved: pays.length };
  });
}

// ---------- visões ----------
export function publicUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  return rest;
}

const CLIENT_SQL = `
  select u.id, u.name, u.email, u.phone, u.role, u.active, u.created_at, u.deleted_at,
         exists (select 1 from push_subscriptions ps where ps.user_id = u.id) as push_enabled,
         (select row_to_json(x) from (
            select s.id, s.plan_id as "planId", s.price, s.weekday, s.time, s.barber_id as "barberId", s.due_day as "dueDay", s.cuts_per_cycle as "cutsPerCycle", s.billing_mode as "billingMode",
                   s.default_service_id as "defaultServiceId", s.start_date as "startDate", s.end_date as "endDate",
                   s.status, coalesce(p.name, '') as "planName", coalesce(b.name, '') as "barberName"
              from subscriptions s
              left join plans p on p.id = s.plan_id
              left join users b on b.id = s.barber_id
             where s.client_id = u.id
             order by (s.status <> 'canceled') desc, s.start_date desc
             limit 1) x) as subscription,
         (select row_to_json(y) from (
            select a.id, a.date, a.time, a.status, a.guest_name as "guestName" from appointments a
             where a.client_id = u.id and a.status = 'scheduled' and a.date >= $1::date
             order by a.date, a.time limit 1) y) as next_appointment,
         (select p.status from payments p where p.client_id = u.id and p.month = $2
           order by (p.status = 'pending') desc limit 1) as payment_status
    from users u
   where u.role = 'client'`;

export async function listClients() {
  return q(`${CLIENT_SQL} and u.deleted_at is null order by u.name`, [today(), currentMonth()]);
}
export async function getClient(id) {
  const c = await one(`${CLIENT_SQL} and u.id = $3`, [today(), currentMonth(), id]);
  if (c?.subscription) {
    await ensureAppointments(today(), addDays(today(), 42)); // para enxergar a próxima renovação
    const packs = await packagesFor(c.subscription);
    c.nextDue = await nextDueFor(c.subscription, null, packs);
    c.cycle = await packageInfo(c.subscription, packs);
  }
  return c;
}

// ---------- vencimentos / renovação ----------
/** Data de vencimento da mensalidade do mês (dia de vencimento limitado ao fim do mês). */
export const dueDate = (month, dueDay) => `${month}-${pad(Math.min(Number(dueDay || 1), daysInMonth(month)))}`;
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);

/** Próximo vencimento ainda não pago de uma assinatura (este mês ou o próximo). */
export async function nextDueFor(sub, allPays, packs) {
  if (!sub || sub.status !== 'active') return null;
  const t = today();
  const pays = allPays
    ? allPays.filter((p) => p.subscriptionId === sub.id)
    : await q(`select subscription_id, month, status, id, amount, package_no, due_date from payments where subscription_id = $1 and month >= $2`, [sub.id, shiftMonth(currentMonth(), -3)]);
  if (isPackage(sub)) return nextPackageDue(sub, pays, packs || (await packagesFor(sub)));
  // vencida e não paga (meses anteriores ou este)
  const overdue = pays
    .filter((p) => p.status === 'pending' && dueDate(p.month, sub.dueDay) < t)
    .sort((a, b) => a.month.localeCompare(b.month))[0];
  if (overdue) {
    const d = dueDate(overdue.month, sub.dueDay);
    return { month: overdue.month, dueDate: d, daysLeft: daysBetween(t, d), amount: Number(overdue.amount), paymentId: overdue.id, overdue: true };
  }
  for (const m of [currentMonth(), shiftMonth(currentMonth(), 1)]) {
    const d = dueDate(m, sub.dueDay);
    const p = pays.find((x) => x.month === m);
    if (d >= t && p?.status !== 'paid') {
      return { month: m, dueDate: d, daysLeft: daysBetween(t, d), amount: Number(p?.amount ?? sub.price), paymentId: p?.id || null, overdue: false };
    }
  }
  return null;
}

/** Pacote: renovação vence no 1º corte de cada pacote (o pacote 1 vence no início). */
function nextPackageDue(sub, pays, packs) {
  const t = today();
  const size = Number(sub.cutsPerCycle);
  const payOf = (p) => pays.find((x) => Number(x.packageNo) === p.no);
  for (const p of packs) {
    const pay = payOf(p);
    if (pay?.status === 'paid') continue;
    if (p.start < t && pay) {
      return { month: p.month, packageNo: p.no, dueDate: p.start, daysLeft: daysBetween(t, p.start), amount: Number(pay.amount), paymentId: pay.id, overdue: true, package: true, size };
    }
    if (p.start >= t) {
      return { month: p.month, packageNo: p.no, dueDate: p.start, daysLeft: daysBetween(t, p.start), amount: Number(pay?.amount ?? sub.price), paymentId: pay?.id || null, overdue: false, package: true, size };
    }
  }
  // todos os pacotes liberados estão pagos: a próxima renovação é no dia fixo depois do último corte
  const lastPack = packs.at(-1);
  if (lastPack && lastPack.cuts.length === lastPack.size) {
    const d = nextFixedDate(lastPack.end, sub.weekday);
    return { month: d.slice(0, 7), packageNo: lastPack.no + 1, dueDate: d, daysLeft: daysBetween(t, d), amount: Number(sub.price), paymentId: null, overdue: false, package: true, size };
  }
  return null;
}

/** Vencidos (não pagos) e vencimentos dos próximos `days` dias. */
export async function dueList(days = 7) {
  const subs = await q(
    `select s.id, s.client_id, s.price, s.due_day, s.status, s.billing_mode, s.cuts_per_cycle, s.start_date, u.name, u.phone, coalesce(p.name, '') as plan_name
       from subscriptions s join users u on u.id = s.client_id left join plans p on p.id = s.plan_id
      where s.status = 'active'`
  );
  await ensureAppointments(today(), addDays(today(), 42));
  const pays = await q(
    `select subscription_id, month, status, id, amount, package_no, due_date from payments where month >= $1`,
    [shiftMonth(currentMonth(), -3)]
  );
  const t = today();
  const out = [];
  const cutsBySub = await cutsOf(subs.filter(isPackage));
  for (const s of subs) {
    const sub = { ...s, status: 'active' };
    const n = await nextDueFor(sub, pays, isPackage(sub) ? await packagesFor(sub, null, cutsBySub.get(s.id) || []) : null);
    if (!n) continue;
    if (n.overdue || n.daysLeft <= days) {
      out.push({ clientId: s.clientId, name: s.name, phone: s.phone, planName: s.planName, ...n });
    }
  }
  out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return { today: t, overdue: out.filter((x) => x.overdue), upcoming: out.filter((x) => !x.overdue) };
}

/** Histórico completo do cliente: cortes e pagamentos. */
export async function clientHistory(clientId) {
  const [cuts, payments, sub] = await Promise.all([
    q(
      `select * from appointment_view where client_id = $1 and (status <> 'scheduled' or date < $2)
        order by date desc, time desc limit 200`,
      [clientId, today()]
    ),
    q('select * from payments where client_id = $1 order by month desc limit 60', [clientId]),
    one(`select due_day from subscriptions where client_id = $1 order by (status <> 'canceled') desc, start_date desc limit 1`, [clientId]),
  ]);
  for (const p of payments) p.dueDate = p.dueDate || dueDate(p.month, sub?.dueDay);
  const done = cuts.filter((c) => c.status === 'done').length;
  const missed = cuts.length - done;
  const paid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount), 0);
  return { cuts, payments, totals: { done, missed, paid: Math.round(paid * 100) / 100, payments: payments.length } };
}

export async function getAppointment(id) {
  return one('select * from appointment_view where id = $1', [id]);
}

/** Mês completo de um cliente, agrupado por semana. */
export async function clientMonth(clientId, month) {
  await ensureMonth(month);
  const first = monthFirst(month);
  const last = monthLast(month);
  const startWk = weekKey(first);
  const appts = await q(
    `select * from appointment_view where client_id = $1 and week_key between $2::date and $3::date`,
    [clientId, startWk, last]
  );
  const t = today();
  const weeks = [];
  // plano mensal: semanas em que o corte do cliente foi trocado por um de convidado
  // ou em que ele avisou que não vinha (o corte passou para outra semana)
  const away = await q(
    `select a.week_key, exists (select 1 from appointments g where g.replaces_id = a.id) as traded
       from appointments a where a.client_id = $1 and a.status = 'transferred' and a.week_key between $2::date and $3::date`,
    [clientId, startWk, last]
  );
  let n = 0;
  for (let wk = startWk; wk <= last; wk = addDays(wk, 7)) {
    const own = appts.find((a) => a.weekKey === wk && !a.guestName) || null;
    const guests = appts.filter((a) => a.weekKey === wk && a.guestName && a.date.startsWith(month)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    // a semana aparece no mês em que o corte cai (semanas na virada do mês)
    const showOwn = own ? own.date.startsWith(month) : wk.startsWith(month);
    if (!showOwn && !guests.length) continue;
    n++;
    const week = { n, weekKey: wk, weekEnd: addDays(wk, 6), isCurrent: weekKey(t) === wk };
    const off = own ? null : away.find((x) => x.weekKey === wk);
    if (showOwn) weeks.push({ ...week, appointment: own, traded: !!off?.traded, skipped: !!off && !off.traded });
    for (const g of guests) weeks.push({ ...week, appointment: g, guest: true });
  }
  // pacote: marca cada corte com "pacote N · corte X/Y"
  const sub = await one(`select * from subscriptions where client_id = $1 order by (status <> 'canceled') desc, start_date desc limit 1`, [clientId]);
  if (isPackage(sub)) {
    const where = new Map();
    for (const p of await packagesFor(sub)) for (const c of p.cuts) where.set(c.id, { no: p.no, pos: c.pos, size: p.size });
    for (const w of weeks) if (w.appointment) w.appointment.pkg = where.get(w.appointment.id) || null;
  }
  // se houver mais de uma cobrança no mês (dois pacotes), mostra a pendente primeiro
  const payment = await one(
    `select * from payments where client_id = $1 and month = $2 order by (status = 'pending') desc, package_no limit 1`,
    [clientId, month]
  );
  return { month, weeks, payment };
}

/** Relatório completo por cliente para o mês. */
export async function monthReport(month, barberId = null) {
  await ensureMonth(month);
  const first = monthFirst(month);
  const last = monthLast(month);
  const t = today();
  const [allSubs, allAppts, pays, services] = await Promise.all([
    q(
      `select distinct on (s.client_id) s.*, u.name, u.phone, coalesce(p.name, '') as plan_name
         from subscriptions s join users u on u.id = s.client_id left join plans p on p.id = s.plan_id
        where s.status <> 'paused' and s.start_date <= $2::date and (s.end_date is null or s.end_date >= $1::date)
        order by s.client_id, s.start_date desc`,
      [first, last]
    ),
    q('select * from appointment_view where date between $1::date and $2::date', [first, last]),
    q('select * from payments where month = $1', [month]),
    q('select id, name from services'),
  ]);
  // filtro por colaborador: só os cortes dele e os clientes que ele atende no mês
  const appts = barberId ? allAppts.filter((a) => a.barberId === barberId) : allAppts;
  const subs = barberId ? allSubs.filter((s) => appts.some((a) => a.clientId === s.clientId)) : allSubs;

  const rows = subs.map((sub) => {
    const mine = appts.filter((a) => a.clientId === sub.clientId);
    const done = mine.filter((a) => a.status === 'done');
    const missed = mine.filter((a) => a.status === 'missed' || (a.status === 'scheduled' && a.date < t));
    const upcoming = mine.filter((a) => a.status === 'scheduled' && a.date >= t);
    const myPays = pays.filter((p) => p.clientId === sub.clientId);
    const pay = myPays.find((p) => p.status !== 'paid') || myPays[0];
    const expected = myPays.length ? myPays.reduce((acc, p) => acc + Number(p.amount), 0) : (sub.billingMode === 'package' ? 0 : Number(sub.price));
    const paidSum = myPays.filter((p) => p.status === 'paid').reduce((acc, p) => acc + Number(p.amount), 0);
    const servicesUsed = {};
    for (const a of done) {
      const n = services.find((s) => s.id === a.serviceId)?.name || 'Sem serviço';
      servicesUsed[n] = (servicesUsed[n] || 0) + 1;
      for (const x of a.extras || []) servicesUsed[`${x.name} (adicional)`] = (servicesUsed[`${x.name} (adicional)`] || 0) + 1;
    }
    const due = done.length + missed.length;
    return {
      clientId: sub.clientId,
      name: sub.name,
      phone: sub.phone,
      planName: sub.planName,
      price: Number(sub.price),
      weekdayName: WEEKDAYS[sub.weekday],
      time: sub.time,
      status: sub.status,
      weeks: mine.length,
      done: done.length,
      missed: missed.length,
      upcoming: upcoming.length,
      attendance: due ? Math.round((done.length / due) * 100) : null,
      datesDone: done.map((a) => a.date).sort(),
      guestCuts: mine.filter((a) => a.guestName).length,
      servicesUsed,
      productsTotal: mine.reduce((s, a) => s + Number(a.productsTotal || 0), 0),
      extrasTotal: mine.reduce((s, a) => s + Number(a.extrasTotal || 0), 0),
      paymentStatus: !myPays.length ? 'none' : myPays.every((p) => p.status === 'paid') ? 'paid' : 'pending',
      paymentId: pay?.id || null,
      paidAt: pay?.paidAt || null,
      paid: paidSum,
      expected,
      packages: myPays.filter((p) => Number(p.packageNo) > 0).length,
    };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));

  const r2 = (v) => Math.round(v * 100) / 100;
  const totals = rows.reduce(
    (s, r) => ({
      clients: s.clients + 1,
      expected: s.expected + r.expected,
      paid: s.paid + r.paid,
      done: s.done + r.done,
      missed: s.missed + r.missed,
      upcoming: s.upcoming + r.upcoming,
      weeks: s.weeks + r.weeks,
      productsTotal: s.productsTotal + r.productsTotal,
      extrasTotal: s.extrasTotal + r.extrasTotal,
    }),
    { clients: 0, expected: 0, paid: 0, done: 0, missed: 0, upcoming: 0, weeks: 0, productsTotal: 0, extrasTotal: 0 }
  );
  totals.expected = r2(totals.expected);
  totals.paid = r2(totals.paid);
  totals.productsTotal = r2(totals.productsTotal);
  totals.extrasTotal = r2(totals.extrasTotal);
  totals.pending = r2(totals.expected - totals.paid);
  const due = totals.done + totals.missed;
  totals.attendance = due ? Math.round((totals.done / due) * 100) : null;
  return { month, rows, totals };
}

// ---------- por colaborador ----------
const cents = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Comissão de um corte: % sobre o serviço + os adicionais (mesma conta em "Meus ganhos" e no relatório do admin). */
export function cutCommission(cut, pct) {
  if (pct === null || pct === undefined) return null;
  const extras = (cut.extras || []).reduce((acc, x) => acc + Number(x.commissionBase || 0), 0);
  return cents(((Number(cut.servicePrice || 0) + extras) * Number(pct)) / 100);
}

/** O que cada colaborador fez no mês. Com barberId, traz também a lista de cortes dele. */
export async function teamReport(month, barberId = null) {
  await ensureMonth(month);
  const t = today();
  const [staff, cuts] = await Promise.all([
    q(`select id, name, role, active, commission_percent from users where role <> 'client' order by name`),
    q('select * from appointment_view where date between $1::date and $2::date order by date, time', [monthFirst(month), monthLast(month)]),
  ]);
  const summary = (person) => {
    const mine = cuts.filter((c) => c.barberId === person.id);
    const done = mine.filter((c) => c.status === 'done');
    const pct = person.commissionPercent;
    const sum = (list, f) => cents(list.reduce((acc, c) => acc + Number(f(c) || 0), 0));
    return {
      id: person.id,
      name: person.name,
      role: person.role,
      active: person.active,
      commissionPercent: pct === null ? null : Number(pct),
      total: mine.length,
      done: done.length,
      missed: mine.filter((c) => c.status === 'missed').length,
      unmarked: mine.filter((c) => c.status === 'scheduled' && c.date < t).length,
      upcoming: mine.filter((c) => c.status === 'scheduled' && c.date >= t).length,
      clients: new Set(mine.map((c) => c.clientId)).size,
      withoutService: done.filter((c) => !c.serviceId).length,
      servicesValue: sum(done, (c) => c.servicePrice),
      extrasValue: sum(done, (c) => c.extrasTotal),
      productsValue: sum(done, (c) => c.productsTotal),
      commission: pct === null ? null : sum(done, (c) => cutCommission(c, pct)),
    };
  };
  const people = staff.map(summary).filter((p) => p.total > 0 || (p.active && p.role === 'collaborator'));
  const person = barberId ? staff.find((s) => s.id === barberId) : null;
  return {
    month,
    people,
    noBarber: cuts.filter((c) => !c.barberId).length,
    cuts: person
      ? cuts.filter((c) => c.barberId === person.id).map((c) => ({
        id: c.id,
        date: c.date,
        time: c.time,
        status: c.status,
        clientId: c.clientId,
        clientName: c.clientName,
        guestName: c.guestName,
        serviceName: c.serviceName || '',
        servicePrice: c.servicePrice,
        extras: (c.extras || []).map((x) => x.name),
        extrasTotal: c.extrasTotal,
        productsTotal: c.productsTotal,
        commission: c.status === 'done' ? cutCommission(c, person.commissionPercent) : null,
      }))
      : [],
  };
}

// ---------- exportação "Painel Mesquita" por período ----------
/**
 * Dados brutos para o arquivo do Painel Mesquita (v1) de `from` a `to` (AAAA-MM-DD):
 * cortes do período (todos os status), cobranças cuja data de referência cai no período
 * (pagamento se pago, senão vencimento, senão dia 1 do mês) e todas as assinaturas.
 * Uma consulta por tipo. As linhas do CSV são montadas em src/painel.js.
 */
export async function painelExport(from, to) {
  await ensureRange(from, to);
  const tz = process.env.TZ || 'America/Sao_Paulo'; // data do pagamento no horário de Brasília
  const [cuts, payments, subscriptions] = await Promise.all([
    q(
      `select v.*, coalesce(pl.name, '') as plan_name, b.commission_percent
         from appointment_view v
         join subscriptions s on s.id = v.subscription_id
         left join plans pl on pl.id = s.plan_id
         left join users b on b.id = v.barber_id
        where v.date between $1::date and $2::date
        order by v.date, v.time, v.client_name`,
      [from, to]
    ),
    q(
      `select * from (
         select p.*, u.name as client_name, u.phone as client_phone, coalesce(pl.name, '') as plan_name,
                b.name as barber_name, s.due_day,
                coalesce(case when p.status = 'paid' then (p.paid_at at time zone $3)::date end,
                         p.due_date, (p.month || '-01')::date) as ref_date
           from payments p
           join subscriptions s on s.id = p.subscription_id
           join users u on u.id = p.client_id
           left join plans pl on pl.id = s.plan_id
           left join users b on b.id = s.barber_id
       ) x
        where x.ref_date between $1::date and $2::date
        order by x.ref_date, x.client_name, x.package_no`,
      [from, to, tz]
    ),
    q(
      `select s.*, u.name as client_name, u.phone as client_phone, coalesce(pl.name, '') as plan_name, b.name as barber_name
         from subscriptions s
         join users u on u.id = s.client_id
         left join plans pl on pl.id = s.plan_id
         left join users b on b.id = s.barber_id
        order by s.start_date, u.name`
    ),
  ]);
  for (const c of cuts) c.commission = c.status === 'done' ? cutCommission(c, c.commissionPercent) ?? 0 : 0;
  for (const p of payments) p.dueDate = p.dueDate || dueDate(p.month, p.dueDay);
  return { from, to, cuts, payments, subscriptions };
}

export async function dashboard(month) {
  const t = today();
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
  await Promise.all([ensurePayments(months), ensureAppointments(t, t)]);

  const [report, hist, todayList, byPlan, active, alerts, missedRows, due] = await Promise.all([
    monthReport(month),
    q(
      `select month,
              coalesce(sum(amount) filter (where status = 'paid'), 0) as paid,
              coalesce(sum(amount) filter (where status <> 'paid'), 0) as pending
         from payments where month = any($1) group by month`,
      [months]
    ),
    q('select * from appointment_view where date = $1 order by time', [t]),
    q(
      `select coalesce(p.name, 'Sem plano') as name, count(*)::int as count, sum(s.price) as revenue
         from subscriptions s left join plans p on p.id = s.plan_id
        where s.status = 'active' group by 1 order by 2 desc`
    ),
    one(`select count(*)::int as n, coalesce(sum(price), 0) as mrr from subscriptions where status = 'active'`),
    q(
      `select * from appointment_view where status = 'scheduled' and date < $1::date
        order by date desc limit 10`,
      [t]
    ),
    q(
      `select client_id, client_name, client_phone, date, time from appointment_view
        where status = 'missed' and date between $1::date and $2::date order by client_name, date`,
      [monthFirst(month), monthLast(month)]
    ),
    dueList(7),
  ]);
  // quem faltou no mês, agrupado por cliente
  const missedMap = new Map();
  for (const r of missedRows) {
    const m = missedMap.get(r.clientId) || { clientId: r.clientId, name: r.clientName, phone: r.clientPhone, dates: [] };
    m.dates.push(r.date);
    missedMap.set(r.clientId, m);
  }
  const missed = [...missedMap.values()].sort((a, b) => b.dates.length - a.dates.length || a.name.localeCompare(b.name));

  return {
    month,
    totals: report.totals,
    activeSubscribers: active.n,
    mrr: Number(active.mrr),
    history: months.map((m) => {
      const h = hist.find((x) => x.month === m);
      return { month: m, paid: Number(h?.paid || 0), pending: Number(h?.pending || 0) };
    }),
    today: todayList,
    byPlan,
    alerts,
    missed,
    due,
  };
}
