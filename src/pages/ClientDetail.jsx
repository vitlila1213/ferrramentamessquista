import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, apptStatus, currentMonth, dateLong, dm, money, monthLabel, STATUS, todayISO, WEEKDAYS } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Avatar, ErrorBox, Field, Icon, Loading, Modal, MonthPicker, PayBadge, SubBadge, useLoad, useToast } from '../ui.jsx';
import ClientForm from '../components/ClientForm.jsx';
import AppointmentModal from '../components/AppointmentModal.jsx';
import WeekCards from '../components/WeekCards.jsx';
import GuestCutModal from '../components/GuestCutModal.jsx';
import PayAheadModal from '../components/PayAheadModal.jsx';
import PaymentModal from '../components/PaymentModal.jsx';
import LaunchCutModal, { canLaunchCut } from '../components/LaunchCutModal.jsx';
import { matches, SearchInput } from '../components/Search.jsx';

export default function ClientDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === 'admin';
  const [month, setMonth] = useState(currentMonth());
  const client = useLoad(() => api(`/clients/${id}`), [id]);
  const md = useLoad(() => api(`/clients/${id}/month?month=${month}`), [id, month]);
  const hist = useLoad(() => api(`/clients/${id}/history`), [id]);
  const [histTab, setHistTab] = useState('cuts');
  const [histQuery, setHistQuery] = useState('');
  const histCuts = (hist.data?.cuts || []).filter((a) => matches(histQuery, a.serviceName, a.guestName, a.barberName, dm(a.date), STATUS[apptStatus(a)].label, ...(a.extras || []).map((x) => x.name)));
  const histPays = (hist.data?.payments || []).filter((p) => matches(histQuery, monthLabel(p.month), p.method, p.status === 'paid' ? 'Pago' : 'Pendente'));
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(null);

  const reloadAll = () => { client.reload(); md.reload(); hist.reload(); };
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [addingGuest, setAddingGuest] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const removeClient = async () => {
    try {
      await api(`/clients/${id}`, { method: 'DELETE' });
      toast(`Cadastro de ${client.data.name.trim()} apagado. O histórico continua nos relatórios.`);
      navigate('/clientes');
    } catch (e) { toast(e.message, 'error'); }
  };
  const c = client.data;
  const sub = c?.subscription;
  const gone = !!c?.deletedAt; // cadastro apagado: só o histórico

  // lançar um corte que já foi feito: pelo botão ou tocando numa semana livre (mensal: só a que ele avisou que não vinha)
  const canEdit = isAdmin && !gone && sub?.status === 'active';
  const canLaunch = canEdit && canLaunchCut(c);
  const canLaunchWeek = (w) => canEdit && !w.traded && w.weekKey <= todayISO() && w.weekEnd >= sub.startDate && (canLaunch || w.skipped);

  const appts = (md.data?.weeks || []).map((w) => w.appointment).filter((a) => a && a.date.startsWith(month));
  const count = (s) => appts.filter((a) => apptStatus(a) === s).length;

  // pacote/semana: registra o pagamento (1 ou vários de uma vez) e libera os próximos cortes
  const [paying, setPaying] = useState(false);
  const [payment, setPayment] = useState(null); // uma cobrança: registrar o pagamento ou corrigir a data
  const openPayment = (p) => setPayment({
    paymentId: p.id, name: c.name, amount: p.amount, paidAt: p.status === 'paid' ? p.paidAt : null, method: p.method,
    label: `Mensalidade ${monthLabel(p.month)}${Number(p.packageNo) > 0 ? ` · ${Number(sub?.cutsPerCycle) === 1 ? 'semana' : 'pacote'} ${p.packageNo}` : ''}`,
  });
  const [launching, setLaunching] = useState(null); // lançar corte já feito: { week } (semana tocada) ou {}

  const togglePay = async () => {
    const p = md.data.payment;
    if (p.status !== 'paid') return openPayment(p);
    try {
      await api(`/payments/${p.id}`, { method: 'POST', body: { status: 'pending' } });
      toast('Pagamento estornado');
      md.reload();
      hist.reload();
      client.reload();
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
            {isAdmin && !gone && <button className="btn primary" onClick={() => setEditing(true)}><Icon name="edit" />Editar</button>}
            {isAdmin && !gone && <button className="btn danger" onClick={() => setDeleting(true)}>Apagar</button>}
          </div>
        </div>
        {gone && (
          <div className="alert red" style={{ marginTop: 14 }}>
            <b>Cadastro apagado em {dm(c.deletedAt.slice(0, 10))}.</b> Os cortes que ele já fez e os pagamentos recebidos continuam aqui e nos relatórios.
          </div>
        )}
        {sub && (
          <div className="grid grid-4" style={{ marginTop: 16 }}>
            <div className="stat"><span className="label">Plano</span><span style={{ fontWeight: 600 }}>{sub.planName}</span></div>
            <div className="stat"><span className="label">Mensalidade</span><span style={{ fontWeight: 600 }} className="gold">{money(sub.price)}</span></div>
            <div className="stat"><span className="label">Dia fixo</span><span style={{ fontWeight: 600 }}>{WEEKDAYS[sub.weekday]} · {sub.time}</span></div>
            <div className="stat"><span className="label">Barbeiro</span><span style={{ fontWeight: 600 }}>{sub.barberName || '—'}</span></div>
          </div>
        )}
        {sub && (
          <div className="row wrap" style={{ marginTop: 14, gap: 10 }}>
            <span className="badge gold">
              {sub.billingMode === 'package' ? `Pacote de ${sub.cutsPerCycle} cortes` : `Paga todo dia ${sub.dueDay}`}
            </span>
            {sub.billingMode === 'package' && c.cycle && (
              <span className="small muted">
                Pacote {c.cycle.no}: {c.cycle.used} de {c.cycle.size} cortes usados
                {c.cycle.lastCut ? ` · último corte em ${dm(c.cycle.lastCut)}` : ''}
                {c.cycle.nextRenewal ? ` · renova em ${dm(c.cycle.nextRenewal)}` : ''}
              </span>
            )}
            <span className="small muted">Início {dm(sub.startDate)}</span>
            {sub.status === 'active' && !gone && <button className="btn sm" onClick={() => setAddingGuest(true)}><Icon name="users" />Corte com parente ou amigo</button>}
          </div>
        )}
        {sub?.billingMode === 'package' && c.cycle?.cuts?.length > 0 && (
          <div className="card" style={{ marginTop: 14, '--glass': 'rgba(255,255,255,.03)', '--shadow': '0 0 0 transparent' }}>
            <div className="row between wrap" style={{ marginBottom: 10 }}>
              <h3>Pacote {c.cycle.no} · {c.cycle.used} de {c.cycle.size} cortes usados</h3>
              {canLaunch && <button className="btn sm" onClick={() => setLaunching({})}><Icon name="scissors" />Lançar corte já feito</button>}
              {isAdmin && c.nextDue?.package && (
                <button className="btn sm success" onClick={() => setPaying(true)}>
                  {Number(sub.cutsPerCycle) === 1 ? 'Registrar pagamento (1 ou mais semanas)' : c.nextDue.packageNo > c.cycle.no ? 'Renovar: registrar pagamento' : `Registrar pagamento do pacote ${c.nextDue.packageNo}`}
                </button>
              )}
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {c.cycle.cuts.map((ct) => {
                const st = STATUS[apptStatus(ct)];
                return (
                  <span key={ct.pos} className={`badge ${st.cls}`} title={ct.guestName ? `${st.label} · convidado` : st.label}>
                    {ct.pos}º · {dm(ct.date)} · {st.label}{ct.guestName ? ` · ${ct.guestName}` : ''}
                  </span>
                );
              })}
              {Array.from({ length: Math.max(0, c.cycle.size - c.cycle.cuts.length) }, (_, i) => (
                <span key={`f${i}`} className="badge">{c.cycle.cuts.length + i + 1}º · a agendar</span>
              ))}
            </div>
            <p className="tiny muted" style={{ marginTop: 10 }}>
              {c.cycle.renewed
                ? `Próximo pacote já liberado: começa em ${dm(c.cycle.nextRenewal)}.`
                : c.cycle.nextRenewal
                  ? `Depois do ${c.cycle.size}º corte, os próximos só entram na agenda quando a renovação for paga (próximo corte seria em ${dm(c.cycle.nextRenewal)}).`
                  : 'Os próximos cortes entram na agenda quando o cliente renovar o pacote.'}
            </p>
          </div>
        )}
        {sub && c.nextDue && (
          <div className={`alert ${c.nextDue.overdue ? 'red' : c.nextDue.daysLeft <= 7 ? '' : 'blue'}`} style={{ marginTop: 14 }}>
            {c.nextDue.overdue
              ? `Mensalidade vencida em ${dm(c.nextDue.dueDate)} — ${money(c.nextDue.amount)} em aberto.`
              : `Próximo vencimento: ${dateLong(c.nextDue.dueDate)} (${c.nextDue.daysLeft === 0 ? 'hoje' : `em ${c.nextDue.daysLeft} dias`})${sub.billingMode === 'package' ? ' · no 1º corte do próximo pacote.' : ` · vence todo dia ${sub.dueDay}.`}`}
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
              <div className="row between wrap" style={{ gap: 8 }}>
                {md.data.payment ? <PayBadge status={md.data.payment.status} /> : <span className="small faint">Sem cobrança</span>}
                {isAdmin && !gone && md.data.payment && (
                  <button className={`btn sm ${md.data.payment.status === 'paid' ? '' : 'success'}`} onClick={togglePay}>
                    {md.data.payment.status === 'paid' ? 'Estornar' : 'Marcar pago'}
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="card">
            {!gone && <div className="alert blue" style={{ marginBottom: 12 }}>
              <b>Remarcar ou avisou que não vem:</b> toque na semana e use "Editar dia e horário" (outro dia da mesma semana ou outra semana, sem contar falta).{' '}
              <b>Levou um parente ou amigo:</b> use "Corte com parente ou amigo"; desconta 1 corte do total.{' '}
              <b>Mudar o dia fixo de toda semana:</b>{' '}
              <button className="login-link" onClick={() => setEditing(true)}>editar o cliente</button> e trocar "Dia fixo da semana".
            </div>}
            <WeekCards weeks={md.data.weeks} canLaunch={canLaunchWeek} onLaunch={(w) => setLaunching({ week: w.weekKey })} onOpen={(a) => setOpen({ ...a, clientName: c.name, clientPhone: c.phone })} />
          </div>
        </>
      )}

      <div className="page-head" style={{ marginBottom: 0 }}>
        <h2>Histórico</h2>
        <div className="tabs" style={{ flex: '0 1 280px' }}>
          <button className={histTab === 'cuts' ? 'active' : ''} onClick={() => setHistTab('cuts')}>Cortes</button>
          <button className={histTab === 'pays' ? 'active' : ''} onClick={() => setHistTab('pays')}>Pagamentos</button>
        </div>
      </div>
      <SearchInput value={histQuery} onChange={setHistQuery} placeholder={histTab === 'cuts' ? 'Pesquisar serviço, barbeiro ou data' : 'Pesquisar mês ou situação'} />
      {hist.error && <ErrorBox error={hist.error} />}
      {!hist.data ? <Loading /> : (
        <div className="card pad-0">
          <div className="row wrap" style={{ padding: '14px 18px', gap: 18, borderBottom: '1px solid var(--border)' }}>
            <span className="small">Cortes feitos <b className="green">{hist.data.totals.done}</b></span>
            <span className="small">Faltas <b className="red">{hist.data.totals.missed}</b></span>
            <span className="small">Total pago <b className="gold">{money(hist.data.totals.paid)}</b></span>
          </div>
          <div className="list">
            {histTab === 'cuts' && histCuts.length === 0 && <div className="empty">{histQuery ? 'Nada encontrado.' : 'Nenhum corte ainda.'}</div>}
            {histTab === 'cuts' && histCuts.map((a) => {
              const st = STATUS[apptStatus(a)];
              return (
                <div key={a.id} className="list-item">
                  <div className="timebox">{dm(a.date)}</div>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{a.serviceName || (a.status === 'done' ? 'Corte' : '—')}{a.guestName && <span className="gold"> · para {a.guestName}</span>}</div>
                    <div className="tiny muted">{WEEKDAYS[new Date(a.date + 'T12:00').getDay()]} · {a.time}{a.barberName ? ` · ${a.barberName}` : ''}{a.extras?.length ? ` · + ${a.extras.map((x) => x.name).join(', ')} (${money(a.extrasTotal)})` : ''}{Number(a.productsTotal) ? ` · produtos ${money(a.productsTotal)}` : ''}</div>
                  </div>
                  <span className={`badge ${st.cls}`}>{st.label}</span>
                </div>
              );
            })}
            {histTab === 'pays' && histPays.length === 0 && <div className="empty">{histQuery ? 'Nada encontrado.' : 'Nenhuma mensalidade ainda.'}</div>}
            {histTab === 'pays' && histPays.map((p) => (
              <div key={p.id} className="list-item">
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{monthLabel(p.month)}</div>
                  <div className="tiny muted">
                    Vencimento {dm(p.dueDate)}{p.paidAt ? ` · pago em ${new Date(p.paidAt).toLocaleDateString('pt-BR')}` : ''}{Number(p.packageNo) > 0 ? ` · ${Number(sub?.cutsPerCycle) === 1 ? 'semana' : 'pacote'} ${p.packageNo}` : ''}{p.method ? ` · ${p.method}` : ''}
                  </div>
                </div>
                {isAdmin && p.status === 'paid' && <button className="btn sm" onClick={() => openPayment(p)} title="Corrigir a data ou a forma de pagamento"><Icon name="edit" />Data</button>}
                <span className="num small">{money(p.amount)}</span>
                <PayBadge status={p.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {deleting && (
        <Modal
          title="Apagar cliente"
          onClose={() => { setDeleting(false); setConfirmName(''); }}
          footer={(
            <>
              <button className="btn" onClick={() => { setDeleting(false); setConfirmName(''); }}>Cancelar</button>
              <button className="btn danger" disabled={confirmName.trim().toLowerCase() !== c.name.trim().toLowerCase()} onClick={removeClient}>Apagar para sempre</button>
            </>
          )}
        >
          <div className="alert red">
            Isto apaga o cadastro de <b>{c.name.trim()}</b>: ele sai da lista de clientes, não entra mais no app, os cortes de hoje em diante saem da agenda e as cobranças em aberto são canceladas. <b>Não dá para desfazer.</b>
          </div>
          <p className="small muted">Os cortes que ele já fez e os pagamentos recebidos <b>continuam</b> no histórico, nos relatórios e no faturamento.</p>
          <Field label={`Para confirmar, digite o nome: ${c.name.trim()}`}>
            <input className="input" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </Field>
        </Modal>
      )}

      {payment && <PaymentModal payment={payment} onClose={() => setPayment(null)} onSaved={reloadAll} />}
      {paying && c.nextDue && <PayAheadModal due={{ ...c.nextDue, clientId: c.id, name: c.name, size: c.nextDue.size || sub.cutsPerCycle }} onClose={() => setPaying(false)} onSaved={reloadAll} />}
      {launching && <LaunchCutModal client={c} week={launching.week} onClose={() => setLaunching(null)} onSaved={() => { setLaunching(null); reloadAll(); }} />}
      {addingGuest && <GuestCutModal client={{ id: c.id, name: c.name }} onClose={() => setAddingGuest(false)} onSaved={() => { setAddingGuest(false); reloadAll(); }} />}
      {editing && <ClientForm client={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reloadAll(); }} />}
      {open && <AppointmentModal appt={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reloadAll(); }} />}
    </div>
  );
}
