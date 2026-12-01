import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, currentMonth, dateLong, money, monthLabel, WEEKDAYS } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, Icon, Loading, PayBadge, SubBadge, useLoad } from '../ui.jsx';
import ClientForm from '../components/ClientForm.jsx';

export default function Clients() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const { data, loading, error, reload } = useLoad(() => api('/clients'), []);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('active');
  const [creating, setCreating] = useState(false);

  const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const list = (data || []).filter((c) => {
    const st = c.subscription?.status || 'none';
    if (status !== 'all' && st !== status) return false;
    return !q || norm(c.name).includes(norm(q)) || (c.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '#');
  });
  const counts = (data || []).reduce((m, c) => ({ ...m, [c.subscription?.status || 'none']: (m[c.subscription?.status || 'none'] || 0) + 1 }), {});

  // admin abre a ficha do cliente; o barbeiro só vê a lista (sem valores)
  const Row = isAdmin ? Link : 'div';

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{isAdmin ? 'Clientes de assinatura' : 'Meus clientes'}</h1>
          <div className="sub">{counts.active || 0} ativos · {counts.paused || 0} pausados · {counts.canceled || 0} cancelados</div>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" />Novo cliente</button>
      </div>

      <div className="row wrap">
        <div className="grow" style={{ position: 'relative', minWidth: 200 }}>
          <input className="input" placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} style={{ paddingLeft: 38 }} />
          <span style={{ position: 'absolute', left: 12, top: 11, color: 'var(--faint)' }}><Icon name="search" size={18} /></span>
        </div>
        <div className="tabs" style={{ flex: '0 1 auto' }}>
          {[['active', 'Ativos'], ['paused', 'Pausados'], ['canceled', 'Cancelados'], ['all', 'Todos']].map(([k, l]) => (
            <button key={k} className={status === k ? 'active' : ''} onClick={() => setStatus(k)}>{l}</button>
          ))}
        </div>
      </div>

      {error && <ErrorBox error={error} />}
      {loading && !data ? <Loading /> : (
        <div className="card pad-0">
          <div className="list">
            {list.length === 0 && <div className="empty">Nenhum cliente encontrado.</div>}
            {list.map((c) => (
              <Row key={c.id} {...(isAdmin ? { to: `/clientes/${c.id}` } : {})} className="list-item">
                <div className="grow">
                  <div className="row" style={{ gap: 8 }}>
                    <span style={{ fontWeight: 600 }}>{c.name}</span>
                    {c.pushEnabled && <span className="gold" title="Notificações ativas"><Icon name="bell" size={14} /></span>}
                  </div>
                  <div className="tiny muted ellipsis">
                    {c.subscription ? `${c.subscription.planName} · ${WEEKDAYS[c.subscription.weekday]} ${c.subscription.time}` : 'Sem assinatura'}
                    {c.nextAppointment && ` · próximo: ${dateLong(c.nextAppointment.date)}`}
                  </div>
                </div>
                <div className="col" style={{ alignItems: 'flex-end', gap: 4 }}>
                  {isAdmin && <span className="num small hide-mobile">{c.subscription ? money(c.subscription.price) : ''}</span>}
                  {c.subscription?.status === 'active' && c.paymentStatus
                    ? <span title={`Mensalidade de ${monthLabel(currentMonth()).toLowerCase()}`}><PayBadge status={c.paymentStatus} /></span>
                    : <SubBadge status={c.subscription?.status} />}
                </div>
              </Row>
            ))}
          </div>
        </div>
      )}
      {creating && <ClientForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
    </div>
  );
}
