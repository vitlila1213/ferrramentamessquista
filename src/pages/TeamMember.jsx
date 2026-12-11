import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, dm, WEEKDAYS, WEEKDAYS_SHORT } from '../api.js';
import { ROLE_LABEL } from '../auth.jsx';
import { Avatar, ErrorBox, Icon, Loading, useLoad } from '../ui.jsx';
import { useCatalog } from '../components/useCatalog.js';
import { matches, SearchInput } from '../components/Search.jsx';

const ALL = 'todos';
const NONE = 'sem-barbeiro';
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // segunda a domingo
const byTime = (a, b) => a.sub.time.localeCompare(b.sub.time) || a.name.localeCompare(b.name);

/**
 * Perfil do colaborador: os clientes que cortam com ele, separados pelo dia fixo de cada um.
 * Em "Todos juntos" aparecem os clientes de toda a equipe, com um quadro para conferência.
 */
export default function TeamMember() {
  const { id = ALL } = useParams();
  const navigate = useNavigate();
  const { team, closedWeekdays } = useCatalog();
  const { data, loading, error } = useLoad(() => api('/clients'), []);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('days');
  const tabsRef = useRef(null);
  useEffect(() => { tabsRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [id, data]);

  const all = id === ALL;
  const member = team.find((m) => m.id === id);
  const active = (data || []).filter((c) => c.subscription?.status === 'active').map((c) => ({ ...c, sub: c.subscription }));
  const barberOf = (c) => c.sub.barberId || NONE;
  const mine = all ? active : active.filter((c) => barberOf(c) === id);
  const inactive = (data || []).filter((c) => c.subscription && c.subscription.status !== 'active' && (all || c.subscription.barberId === id)).length;
  const list = mine.filter((c) => matches(query, c.name, c.phone, c.sub.planName, c.sub.barberName, WEEKDAYS[c.sub.weekday], c.sub.time));

  // abas: todos + quem tem cliente ou ainda está ativo
  const counts = active.reduce((m, c) => ({ ...m, [barberOf(c)]: (m[barberOf(c)] || 0) + 1 }), {});
  const tabs = [
    [ALL, 'Todos juntos', active.length],
    ...team.filter((m) => counts[m.id] || (m.role === 'collaborator' && m.active !== false) || m.id === id).map((m) => [m.id, m.name.trim().split(' ')[0], counts[m.id] || 0]),
    ...(counts[NONE] ? [[NONE, 'Sem barbeiro', counts[NONE]]] : []),
  ];
  const days = WEEK_ORDER.filter((d) => !closedWeekdays.includes(d) || mine.some((c) => c.sub.weekday === d));
  const title = all ? 'Todos juntos' : id === NONE ? 'Sem barbeiro' : member?.name || 'Colaborador';
  const packages = mine.filter((c) => c.sub.billingMode === 'package').length;
  const busiest = days.map((d) => [d, mine.filter((c) => c.sub.weekday === d).length]).sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="stack">
      <Link to="/equipe" className="small muted row" style={{ gap: 4 }}><Icon name="left" size={16} />Equipe</Link>

      <div className="tabs" role="tablist" aria-label="Colaborador" ref={tabsRef}>
        {tabs.map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={id === k} className={id === k ? 'active' : ''} onClick={() => navigate(`/equipe/${k}`, { replace: true })}>
            {label} <span className="faint">{n}</span>
          </button>
        ))}
      </div>

      <div className="card">
        <div className="row" style={{ gap: 14 }}>
          {all ? <div className="avatar lg"><Icon name="users" /></div> : <Avatar name={title} lg />}
          <div className="grow" style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 22 }} className="ellipsis">{title}</h1>
            <div className="small muted ellipsis">
              {all ? 'Clientes ativos de toda a equipe, para conferência'
                : member ? [ROLE_LABEL[member.role], member.phone, member.commissionPercent != null && `comissão ${String(member.commissionPercent).replace('.', ',')}%`, member.active === false && 'inativo'].filter(Boolean).join(' · ')
                  : 'Clientes ativos sem barbeiro definido'}
            </div>
          </div>
        </div>
        <div className="grid grid-4" style={{ marginTop: 16 }}>
          <div className="stat"><span className="label">Clientes ativos</span><span className="value">{mine.length}</span></div>
          <div className="stat"><span className="label">Pacote / mensal</span><span className="value">{packages} / {mine.length - packages}</span></div>
          <div className="stat"><span className="label">Dia mais cheio</span><span className="value">{busiest?.[1] ? WEEKDAYS_SHORT[busiest[0]] : '—'}</span><span className="hint">{busiest?.[1] ? `${busiest[1]} cliente${busiest[1] === 1 ? '' : 's'}` : ''}</span></div>
          <div className="stat"><span className="label">Pausados / cancelados</span><span className="value">{inactive}</span><span className="hint">não aparecem abaixo</span></div>
        </div>
      </div>

      {all && data && <Conference active={active} team={team} days={days} />}

      <div className="filters">
        <SearchInput value={query} onChange={setQuery} placeholder={all ? 'Pesquisar cliente, barbeiro ou dia' : 'Pesquisar cliente, plano ou dia'} />
        <div className="tabs" style={{ flex: '0 0 auto' }}>
          <button className={view === 'days' ? 'active' : ''} onClick={() => setView('days')}>Por dia</button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}>Lista</button>
        </div>
      </div>

      {error && <ErrorBox error={error} />}
      {loading && !data ? <Loading /> : view === 'days' ? (
        <>
        {!query && days.some((d) => !mine.some((c) => c.sub.weekday === d)) && (
          <div className="small muted">Sem clientes: {days.filter((d) => !mine.some((c) => c.sub.weekday === d)).map((d) => WEEKDAYS[d]).join(', ')}.</div>
        )}
        <div className="grid grid-days">
          {days.filter((d) => list.some((c) => c.sub.weekday === d)).map((d) => {
            const rows = list.filter((c) => c.sub.weekday === d).sort(byTime);
            return (
              <div key={d} className="card pad-0">
                <div className="row between" style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)' }}>
                  <b>{WEEKDAYS[d]}</b>
                  <span className="badge">{rows.length} cliente{rows.length === 1 ? '' : 's'}</span>
                </div>
                <div className="list">
                  {rows.map((c) => <ClientRow key={c.id} c={c} showBarber={all} />)}
                </div>
              </div>
            );
          })}
          {list.length === 0 && <div className="card empty">{query ? `Ninguém encontrado para “${query}”.` : 'Nenhum cliente ativo.'}</div>}
        </div>
        </>
      ) : (
        <div className="card pad-0">
          <div className="list">
            {list.length === 0 && <div className="empty">{query ? `Ninguém encontrado para “${query}”.` : 'Nenhum cliente ativo.'}</div>}
            {[...list].sort((a, b) => a.name.localeCompare(b.name)).map((c) => <ClientRow key={c.id} c={c} showBarber={all} showDay />)}
          </div>
        </div>
      )}
    </div>
  );
}

function ClientRow({ c, showBarber, showDay }) {
  const next = c.nextAppointment;
  return (
    <Link to={`/clientes/${c.id}`} className="list-item">
      <span className="num small" style={{ fontWeight: 700, minWidth: showDay ? 74 : 44 }}>{showDay ? `${WEEKDAYS_SHORT[c.sub.weekday]} ${c.sub.time}` : c.sub.time}</span>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="ellipsis" style={{ fontWeight: 600 }}>{c.name.trim()}</div>
        <div className="tiny muted ellipsis">
          {[showBarber && (c.sub.barberName || 'Sem barbeiro'), c.sub.billingMode === 'package' ? `Pacote de ${c.sub.cutsPerCycle}` : 'Mensal', ].filter(Boolean).join(' · ')}
        </div>
      </div>
      {next && (
        <div className="col" style={{ alignItems: 'flex-end', flex: 'none' }}>
          <span className="tiny faint">próximo</span>
          <span className="small num" title={next.guestName ? `Corte de ${next.guestName}` : undefined}>{dm(next.date)}{next.guestName ? ' *' : ''}</span>
        </div>
      )}
      <Icon name="right" size={16} />
    </Link>
  );
}

/** Quadro de conferência: quantos clientes cada colaborador tem em cada dia da semana. */
function Conference({ active, team, days }) {
  const ids = [...new Set(active.map((c) => c.sub.barberId || NONE))];
  const rows = ids
    .map((bid) => ({ bid, name: bid === NONE ? 'Sem barbeiro' : (team.find((m) => m.id === bid)?.name || active.find((c) => c.sub.barberId === bid)?.sub.barberName || '—').trim() }))
    .sort((a, b) => (a.bid === NONE) - (b.bid === NONE) || a.name.localeCompare(b.name));
  const count = (bid, d) => active.filter((c) => (c.sub.barberId || NONE) === bid && (d == null || c.sub.weekday === d)).length;
  return (
    <div className="card pad-0">
      <div style={{ padding: '14px 18px 4px' }}>
        <b>Conferência da semana</b>
        <div className="tiny muted">Clientes ativos de cada colaborador por dia fixo. Toque no nome para abrir o perfil.</div>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Colaborador</th>{days.map((d) => <th key={d} style={{ textAlign: 'center' }}>{WEEKDAYS_SHORT[d]}</th>)}<th style={{ textAlign: 'center' }}>Total</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.bid}>
                <td style={{ whiteSpace: 'nowrap' }}><Link to={`/equipe/${r.bid}`} style={{ fontWeight: 600 }}>{r.name}</Link></td>
                {days.map((d) => { const n = count(r.bid, d); return <td key={d} className="num" style={{ textAlign: 'center', color: n ? undefined : 'var(--faint)' }}>{n || '·'}</td>; })}
                <td className="num gold" style={{ textAlign: 'center', fontWeight: 700 }}>{count(r.bid)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td>Total</td>{days.map((d) => <td key={d} className="num" style={{ textAlign: 'center' }}>{active.filter((c) => c.sub.weekday === d).length}</td>)}<td className="num gold" style={{ textAlign: 'center' }}>{active.length}</td></tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
