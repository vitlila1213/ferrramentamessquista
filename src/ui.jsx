import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { monthLabel, shiftMonth, STATUS, apptStatus } from './api.js';

// ---------- ícones (traço) ----------
const P = {
  dashboard: 'M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z',
  calendar: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.87M16 4.13A3 3 0 0 1 16 10',
  report: 'M9 17v-6M13 17V7M17 17v-3M4 4h16v16H4z',
  box: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8',
  team: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  home: 'M3 11l9-8 9 8M5 10v10h14V10',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  plus: 'M12 5v14M5 12h14',
  left: 'M15 18l-6-6 6-6',
  right: 'M9 18l6-6-6-6',
  x: 'M18 6L6 18M6 6l12 12',
  check: 'M20 6L9 17l-5-5',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  print: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z',
  money: 'M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
};
export function Icon({ name, size }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      style={size ? { width: size, height: size } : undefined} aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}

// ---------- toast ----------
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [t, setT] = useState(null);
  const show = useCallback((msg, type = 'ok') => {
    setT({ msg, type, k: Math.random() });
  }, []);
  useEffect(() => {
    if (!t) return;
    const h = setTimeout(() => setT(null), 3500);
    return () => clearTimeout(h);
  }, [t]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && <div key={t.k} className={`toast ${t.type === 'error' ? 'error' : ''}`} role="status">{t.msg}</div>}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------- modal ----------
export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon sm" onClick={onClose} aria-label="Fechar"><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function MonthPicker({ value, onChange }) {
  return (
    <div className="monthpicker">
      <button className="btn ghost icon sm" onClick={() => onChange(shiftMonth(value, -1))} aria-label="Mês anterior"><Icon name="left" /></button>
      <span>{monthLabel(value)}</span>
      <button className="btn ghost icon sm" onClick={() => onChange(shiftMonth(value, 1))} aria-label="Próximo mês"><Icon name="right" /></button>
    </div>
  );
}

export const initials = (name = '') =>
  name.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

export function Avatar({ name, lg }) {
  return <div className={`avatar ${lg ? 'lg' : ''}`}>{initials(name)}</div>;
}

export function StatusBadge({ appt }) {
  const s = STATUS[apptStatus(appt)];
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
}

export function PayBadge({ status }) {
  if (status === 'paid') return <span className="badge green">Pago</span>;
  if (status === 'pending') return <span className="badge amber">Pendente</span>;
  return <span className="badge">—</span>;
}

export function SubBadge({ status }) {
  if (status === 'active') return <span className="badge green">Ativa</span>;
  if (status === 'paused') return <span className="badge amber">Pausada</span>;
  if (status === 'canceled') return <span className="badge red">Cancelada</span>;
  return <span className="badge">Sem assinatura</span>;
}

/** Horários cheios: de meia em meia hora, das 06:00 às 22:00. */
export const TIME_SLOTS = Array.from({ length: 33 }, (_, i) => {
  const m = 6 * 60 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`;
});

export function TimeSelect({ value, onChange, required }) {
  // mantém um horário antigo "picado" visível para não perder a informação
  const options = value && !TIME_SLOTS.includes(value) ? [value, ...TIME_SLOTS] : TIME_SLOTS;
  return (
    <select className="input" value={value || ''} onChange={(e) => onChange(e.target.value)} required={required}>
      {!value && <option value="">Selecione…</option>}
      {options.map((t) => <option key={t} value={t}>{t}{TIME_SLOTS.includes(t) ? '' : ' (fora do padrão)'}</option>)}
    </select>
  );
}

/**
 * Campo para o admin definir a senha de alguém. Fica visível (para passar ao cliente),
 * mas sem correção automática: no celular o teclado colocava a 1ª letra maiúscula e
 * um espaço no fim, e a senha salva não batia com a digitada no login.
 */
export function PasswordInput({ value, onChange, placeholder, required }) {
  return (
    <input
      className="input"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\s+$/, ''))}
      placeholder={placeholder}
      required={required}
      autoCapitalize="none"
      autoCorrect="off"
      autoComplete="new-password"
      spellCheck={false}
      inputMode="text"
    />
  );
}

export function Field({ label, children, full }) {
  return <div className={`field ${full ? 'full' : ''}`}><label>{label}</label>{children}</div>;
}

/** Carrega dados e expõe reload. */
export function useLoad(fn, deps) {
  const [state, set] = useState({ data: null, loading: true, error: null });
  const reload = useCallback(() => {
    set((s) => ({ ...s, loading: true }));
    return fn()
      .then((data) => set({ data, loading: false, error: null }))
      .catch((error) => set({ data: null, loading: false, error }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  // atualiza sozinho quando o app volta para a frente (outra aba/aparelho pode ter mudado os dados)
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 5000) return;
      last = Date.now();
      fn().then((data) => set({ data, loading: false, error: null })).catch(() => {});
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    const timer = setInterval(refresh, 60000); // e a cada minuto com a tela aberta
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  return { ...state, reload };
}

export function Loading() {
  return <div className="empty">Carregando…</div>;
}
export function ErrorBox({ error }) {
  return <div className="alert red">{error?.message || 'Erro ao carregar.'}</div>;
}
