const TOKEN_KEY = 'mesquita_token';

export const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
};
export const setToken = (t) => {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
};

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* sem corpo */ }
  if (!res.ok) {
    const err = new Error(data?.error || `Erro ${res.status}`);
    err.status = res.status;
    if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('mesquita:logout'));
    throw err;
  }
  return data;
}

// ---------- formatação ----------
export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (v) => brl.format(Number(v || 0));

export const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const todayISO = () => toISO(new Date());
export const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return toISO(d); };
export const weekStart = (s) => { const wd = parseISO(s).getDay(); return addDays(s, wd === 0 ? -6 : 1 - wd); };
export const currentMonth = () => todayISO().slice(0, 7);
export const shiftMonth = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
export const monthLabel = (m) => { const [y, mm] = m.split('-').map(Number); return `${MONTHS[mm - 1]} ${y}`; };
export const monthShort = (m) => MONTHS[Number(m.split('-')[1]) - 1].slice(0, 3);
export const dm = (s) => { const d = parseISO(s); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
export const dateLong = (s) => { const d = parseISO(s); return `${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
export const wdShort = (s) => WEEKDAYS_SHORT[parseISO(s).getDay()];

export const STATUS = {
  scheduled: { label: 'Agendado', cls: 'blue' },
  done: { label: 'Realizado', cls: 'green' },
  missed: { label: 'Faltou', cls: 'red' },
  late: { label: 'Pendente', cls: 'amber' },
};
/** Nome mostrado no corte: o do cliente ou "Fulano (convidado de Cliente)". */
export const apptWho = (a) => (a.guestName ? `${a.guestName} (convidado de ${(a.clientName || '').trim()})` : a.clientName);
export const apptStatus = (a) => (a.status === 'scheduled' && a.date < todayISO() ? 'late' : a.status);
