import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, apptStatus, currentMonth, money, monthLabel, WEEKDAYS } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Avatar, ErrorBox, Icon, Loading, MonthPicker, PayBadge, SubBadge, useLoad, useToast } from '../ui.jsx';
import ClientForm from '../components/ClientForm.jsx';
import AppointmentModal from '../components/AppointmentModal.jsx';
import WeekCards from '../components/WeekCards.jsx';

export default function ClientDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === 'admin';
  const [month, setMonth] = useState(currentMonth());
  const client = useLoad(() => api(`/clients/${id}`), [id]);
  const md = useLoad(() => api(`/clients/${id}/month?month=${month}`), [id, month]);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(null);

  const reloadAll = () => { client.reload(); md.reload(); };
  const c = client.data;
  const sub = c?.subscription;

  const appts = (md.data?.weeks || []).map((w) => w.appointment).filter((a) => a && a.date.startsWith(month));
  const count = (s) => appts.filter((a) => apptStatus(a) === s).length;

  const togglePay = async () => {
    const p = md.data.payment;
    try {
      await api(`/payments/${p.id}`, { method: 'POST', body: { status: p.status === 'paid' ? 'pending' : 'paid', method: 'pix' } });
      toast(p.status === 'paid' ? 'Pagamento estornado' : 'Pagamento registrado ✔');
      md.reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  if (client.error) return <ErrorBox error={client.error} />;
  if (!c) return <Loading />;
  const wa = (c.phone || '').replace(/\D/g, '');

  return (
    <div className="stack">
      <Link to="/clientes" className="small muted row" style={{ gap: 4 }}><Icon name="left" size={16} />Clientes</Link>

      <div className="card">
        <div className="row wrap" style={{ gap: 14 }}>
          <Avatar name={c.name} lg />
          <div className="grow" style={{ minWidth: 180 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <h1>{c.name}</h1>
              <SubBadge status={sub?.status} />
            </div>
            <div className="small muted" style={{ marginTop: 4 }}>
              {c.phone}{c.email ? ` · ${c.email}` : ''}{c.pushEnabled ? ' · 🔔 notificações ativas' : ''}
            </div>
          </div>
          <div className="row">
            {wa && <a className="btn" href={`https://wa.me/55${wa}`} target="_blank" rel="noreferrer">WhatsApp</a>}
            {isAdmin && <button className="btn primary" onClick={() => setEditing(true)}><Icon name="edit" />Editar</button>}
          </div>
        </div>
        {sub && (
          <div className="grid grid-4" style={{ marginTop: 16 }}>
            <div className="stat"><span className="label">Plano</span><span style={{ fontWeight: 600 }}>{sub.planName}</span></div>
            <div className="stat"><span className="label">Mensalidade</span><span style={{ fontWeight: 600 }} className="gold">{money(sub.price)}</span></div>
            <div className="stat"><span className="label">Dia fixo</span><span style={{ fontWeight: 600 }}>{WEEKDAYS[sub.weekday]} · {sub.time}</span></div>
            <div className="stat"><span className="label">Barbeiro</span><span style={{ fontWeight: 600 }}>{sub.barberName || '—'}</span></div>
          </div>
        )}
      </div>

      <div className="page-head" style={{ marginBottom: 0 }}>
        <h2>Mês completo</h2>
        <MonthPicker value={month} onChange={setMonth} />
      </div>

      {md.error && <ErrorBox error={md.error} />}
      {!md.data ? <Loading /> : (
        <>
          <div className="grid grid-4">
            <div className="card stat"><span className="label">Cortes no mês</span><span className="value">{appts.length}</span></div>
            <div className="card stat"><span className="label">Já foi</span><span className="value green">{count('done')}</span></div>
            <div className="card stat"><span className="label">Faltas / sem baixa</span><span className="value red">{count('missed') + count('late')}</span></div>
            <div className="card stat">
              <span className="label">Mensalidade {monthLabel(month).split(' ')[0]}</span>
              <div className="row between">
                {md.data.payment ? <PayBadge status={md.data.payment.status} /> : <span className="small faint">Sem cobrança</span>}
                {isAdmin && md.data.payment && (
                  <button className={`btn sm ${md.data.payment.status === 'paid' ? '' : 'success'}`} onClick={togglePay}>
                    {md.data.payment.status === 'paid' ? 'Estornar' : 'Marcar pago'}
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="card">
            <p className="small muted" style={{ marginBottom: 12 }}>Toque em uma semana para registrar o corte, escolher o serviço{isAdmin ? ' ou realocar o dia' : ''}.</p>
            <WeekCards weeks={md.data.weeks} onOpen={(a) => setOpen({ ...a, clientName: c.name, clientPhone: c.phone })} />
          </div>
        </>
      )}

      {editing && <ClientForm client={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reloadAll(); }} />}
      {open && <AppointmentModal appt={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); md.reload(); client.reload(); }} />}
    </div>
  );
}
