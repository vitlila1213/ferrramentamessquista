import { useMemo, useState } from 'react';
import { api, addDays, dateLong, dm, parseISO, todayISO, weekStart, WEEKDAYS_SHORT } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, Icon, Loading, StatusBadge, useLoad } from '../ui.jsx';
import AppointmentModal from '../components/AppointmentModal.jsx';
import { useCatalog } from '../components/useCatalog.js';

export default function Agenda() {
  const { user } = useAuth();
  const { barbers, closedWeekdays } = useCatalog();
  const isBarber = user.role === 'collaborator';
  const isClosed = (d) => closedWeekdays.includes(parseISO(d).getDay());
  const t = todayISO();
  const [wk, setWk] = useState(weekStart(t));
  const [day, setDay] = useState(t);
  const [view, setView] = useState('day');
  const [barber, setBarber] = useState(isBarber ? user.id : '');
  const [open, setOpen] = useState(null);

  const to = addDays(wk, 6);
  const { data, loading, error, reload } = useLoad(
    () => api(`/appointments?from=${wk}&to=${to}${barber ? `&barberId=${barber}` : ''}`),
    [wk, barber]
  );

  const days = Array.from({ length: 7 }, (_, i) => addDays(wk, i));
  const byDay = useMemo(() => {
    const m = {};
    for (const a of data || []) (m[a.date] = m[a.date] || []).push(a);
    return m;
  }, [data]);

  const goWeek = (n) => {
    const nw = addDays(wk, n * 7);
    setWk(nw);
    setDay(n === 0 ? t : nw);
  };
  const list = view === 'day' ? byDay[day] || [] : data || [];
  const stats = (data || []).reduce((s, a) => ({ ...s, [a.status]: (s[a.status] || 0) + 1 }), {});

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{isBarber ? 'Minha agenda' : 'Agenda da semana'}</h1>
          <div className="sub">{dm(wk)} a {dm(to)} · {data?.length || 0} cortes · {stats.done || 0} realizados</div>
        </div>
        <div className="row wrap">
          <button className="btn icon" onClick={() => goWeek(-1)} aria-label="Semana anterior"><Icon name="left" /></button>
          <button className="btn" onClick={() => { setWk(weekStart(t)); setDay(t); }}>Hoje</button>
          <button className="btn icon" onClick={() => goWeek(1)} aria-label="Próxima semana"><Icon name="right" /></button>
        </div>
      </div>

      <div className="row wrap between">
        <div className="tabs" style={{ flex: '0 1 260px' }}>
          <button className={view === 'day' ? 'active' : ''} onClick={() => setView('day')}>Por dia</button>
          <button className={view === 'week' ? 'active' : ''} onClick={() => setView('week')}>Semana toda</button>
        </div>
        {!isBarber && (
          <select className="input" style={{ width: 'auto', minWidth: 180 }} value={barber} onChange={(e) => setBarber(e.target.value)}>
            <option value="">Todos os barbeiros</option>
            {barbers.map((b) => <option key={b.id} value={b.id}>{b.id === user.id ? `${b.name} (eu)` : b.name}</option>)}
          </select>
        )}
      </div>

      <p className="tiny muted" style={{ margin: '-4px 2px 0' }}>
        {isBarber
          ? 'Toque num corte para registrar o serviço, os produtos ou a falta.'
          : 'Toque num corte para registrar, escolher o serviço ou remarcar o dia (dentro da mesma semana).'}
      </p>

      {view === 'day' && (
        <div className="daystrip">
          {days.map((d) => {
            const closed = isClosed(d) && !(byDay[d] || []).length;
            return (
              <button
                key={d}
                className={`${d === day ? 'active' : ''} ${d === t ? 'today' : ''} ${closed ? 'closed' : ''}`}
                onClick={() => setDay(d)}
                title={closed ? 'Barbearia fechada' : undefined}
              >
                <small>{WEEKDAYS_SHORT[parseISO(d).getDay()]}</small>
                <b>{parseISO(d).getDate()}</b>
                {closed ? <span className="closed-tag">Fechado</span> : <span className="count">{(byDay[d] || []).length}</span>}
              </button>
            );
          })}
        </div>
      )}

      {error && <ErrorBox error={error} />}
      {loading && !data ? <Loading /> : (
        <div className="card pad-0">
          {view === 'day' && <div style={{ padding: '14px 16px 4px' }}><h2>{dateLong(day)}</h2></div>}
          <div className="list">
            {list.length === 0 && (
              <div className="empty">{view === 'day' && isClosed(day) ? 'Barbearia fechada neste dia.' : 'Nenhum corte agendado.'}</div>
            )}
            {list.map((a, i) => (
              <div key={a.id}>
                {view === 'week' && (i === 0 || list[i - 1].date !== a.date) && (
                  <div className="small muted" style={{ padding: '12px 16px 4px', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>{dateLong(a.date)}</div>
                )}
                <button className="list-item" onClick={() => setOpen(a)}>
                  <div className="timebox">{a.time}</div>
                  <div className="grow">
                    <div className="ellipsis" style={{ fontWeight: 600 }}>{a.clientName}</div>
                    <div className="tiny muted ellipsis">{a.serviceName || 'Serviço a definir'} · {a.barberName || 'Sem barbeiro'}</div>
                  </div>
                  <StatusBadge appt={a} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {open && <AppointmentModal appt={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </div>
  );
}
