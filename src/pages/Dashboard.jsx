import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, currentMonth, money, monthShort, monthLabel, dateLong, dm, todayISO } from '../api.js';
import { ErrorBox, Icon, Loading, MonthPicker, StatusBadge, useLoad, useToast } from '../ui.jsx';
import AppointmentModal from '../components/AppointmentModal.jsx';
import PayAheadModal from '../components/PayAheadModal.jsx';

const short = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace('.', ',')}k` : Math.round(v).toString());

/** Barras: dourado = recebido, cinza = pendente; no topo, o total previsto do mês. */
function RevenueChart({ data }) {
  const W = 620, H = 240, padL = 8, padB = 28, padT = 30;
  const max = Math.max(1, ...data.map((d) => d.paid + d.pending));
  const bw = (W - padL * 2) / data.length;
  const scale = (v) => (v / max) * (H - padB - padT);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Faturamento de assinaturas por mês: previsto, recebido e pendente">
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line key={f} x1={padL} x2={W - padL} y1={H - padB - f * (H - padB - padT)} y2={H - padB - f * (H - padB - padT)} stroke="rgba(255,255,255,.08)" strokeDasharray="3 4" />
      ))}
      {data.map((d, i) => {
        const x = padL + i * bw + bw * 0.22;
        const w = bw * 0.56;
        const hp = scale(d.paid);
        const hq = scale(d.pending);
        const yPaid = H - padB - hp;
        const total = d.paid + d.pending;
        const last = i === data.length - 1;
        return (
          <g key={d.month}>
            <title>{`${monthLabel(d.month)}: previsto ${money(total)} · recebido ${money(d.paid)} · pendente ${money(d.pending)}`}</title>
            {hq > 0 && <rect x={x} y={yPaid - hq} width={w} height={hq} rx="4" fill="rgba(255,255,255,.16)" />}
            {hp > 0 && <rect x={x} y={yPaid} width={w} height={hp} rx="4" fill={last ? '#f0cd84' : '#d9ab52'} />}
            {/* total previsto no topo */}
            {total > 0 && (
              <text x={x + w / 2} y={yPaid - hq - 8} textAnchor="middle" fontSize="12.5" fill="#f6efe8" fontWeight="700">{short(total)}</text>
            )}
            {/* recebido dentro da barra, quando cabe e é diferente do total */}
            {hp > 22 && d.pending > 0 && (
              <text x={x + w / 2} y={yPaid + 15} textAnchor="middle" fontSize="11" fill="#22170a" fontWeight="700">{short(d.paid)}</text>
            )}
            <text x={x + w / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="rgba(246,239,232,.6)">{monthShort(d.month)}</text>
          </g>
        );
      })}
    </svg>
  );
}

const dueText = (d) => {
  if (d.overdue) return `venceu ${d.daysLeft === -1 ? 'ontem' : `há ${-d.daysLeft} dias`} (${dm(d.dueDate)})`;
  if (d.daysLeft === 0) return 'vence hoje';
  if (d.daysLeft === 1) return `vence amanhã (${dm(d.dueDate)})`;
  return `vence em ${d.daysLeft} dias (${dm(d.dueDate)})`;
};

const waLink = (d) => {
  const phone = (d.phone || '').replace(/\D/g, '');
  if (!phone) return null;
  const first = d.name.split(' ')[0];
  const msg = d.overdue
    ? `Olá ${first}! Sua assinatura da Barbearia Mesquita venceu em ${dm(d.dueDate)}. Renove para continuar com seus cortes da semana ✂️`
    : `Olá ${first}! Sua assinatura da Barbearia Mesquita vence ${d.daysLeft === 0 ? 'hoje' : `em ${dm(d.dueDate)}`}. Renove para garantir seus cortes da semana ✂️`;
  return `https://wa.me/55${phone}?text=${encodeURIComponent(msg)}`;
};

function DueCard({ due, onPaid }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const [paying, setPaying] = useState(null); // pacote/semana: escolhe quantos pagar
  const list = [...due.overdue, ...due.upcoming];
  const pay = async (d) => {
    if (d.package) return setPaying(d);
    setBusy(d.clientId + d.month);
    try {
      if (d.paymentId) await api(`/payments/${d.paymentId}`, { method: 'POST', body: { status: 'paid', method: 'pix' } });
      else await api('/payments/renew', { method: 'POST', body: { clientId: d.clientId, month: d.month, packageNo: d.packageNo, dueDate: d.dueDate, method: 'pix' } });
      toast(`Renovação de ${d.name} registrada ✔`);
      onPaid();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(null); }
  };
  return (
    <div className="card pad-0">
      <div className="card-head" style={{ padding: '16px 18px 0' }}>
        <h2>Vencimentos próximos</h2>
        <div className="row" style={{ gap: 6 }}>
          {due.overdue.length > 0 && <span className="badge red">{due.overdue.length} vencido{due.overdue.length > 1 ? 's' : ''}</span>}
          <span className="badge amber">{due.upcoming.length} em 7 dias</span>
        </div>
      </div>
      <div className="list">
        {list.length === 0 && <div className="empty">Nenhuma mensalidade vencendo nos próximos 7 dias ✔</div>}
        {list.map((d) => {
          const wa = waLink(d);
          return (
            <div key={d.clientId + d.month} className="list-item">
              <div className="grow">
                <Link to={`/clientes/${d.clientId}`} style={{ fontWeight: 600 }}>{d.name}</Link>
                <div className={`tiny ${d.overdue ? 'red' : d.daysLeft <= 1 ? 'gold' : 'muted'}`}>
                  {d.planName}{d.package ? (Number(d.size) === 1 ? ' · semanal' : ` · pacote ${d.packageNo}`) : ''} · {money(d.amount)} · {dueText(d)}
                </div>
              </div>
              {wa && <a className="btn sm" href={wa} target="_blank" rel="noreferrer" title="Lembrar pelo WhatsApp">WhatsApp</a>}
              <button className="btn sm success" disabled={busy === d.clientId + d.month} onClick={() => pay(d)}>Pago</button>
            </div>
          );
        })}
      </div>
      {paying && <PayAheadModal due={paying} onClose={() => setPaying(null)} onSaved={onPaid} />}
    </div>
  );
}

function MissedCard({ missed, month }) {
  const total = missed.reduce((s, m) => s + m.dates.length, 0);
  return (
    <div className="card pad-0">
      <div className="card-head" style={{ padding: '16px 18px 0' }}>
        <h2>Quem faltou em {monthLabel(month).split(' ')[0].toLowerCase()}</h2>
        <span className="badge red">{total} falta{total === 1 ? '' : 's'}</span>
      </div>
      <div className="list">
        {missed.length === 0 && <div className="empty">Ninguém faltou neste mês ✔</div>}
        {missed.map((m) => (
          <Link key={m.clientId} to={`/clientes/${m.clientId}`} className="list-item">
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{m.name}</div>
              <div className="tiny muted">Faltou em {m.dates.map(dm).join(', ')}</div>
            </div>
            <span className="badge red">{m.dates.length}×</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [month, setMonth] = useState(currentMonth());
  const { data, loading, error, reload } = useLoad(() => api(`/dashboard?month=${month}`), [month]);
  const [open, setOpen] = useState(null);
  const t = data?.totals;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Painel</h1>
          <div className="sub">Faturamento e frequência das assinaturas</div>
        </div>
        <MonthPicker value={month} onChange={setMonth} />
      </div>

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <div className="grid grid-5">
            <div className="card stat">
              <span className="label">Previsto no mês</span>
              <span className="value">{money(t.expected)}</span>
              <span className="hint">{t.clients} assinantes no mês</span>
            </div>
            <div className="card stat">
              <span className="label">Recebido</span>
              <span className="value gold">{money(t.paid)}</span>
              <span className="hint">a receber {money(t.pending)}</span>
            </div>
            <div className="card stat">
              <span className="label">Extras vendidos</span>
              <span className="value">{money(t.productsTotal + (t.extrasTotal || 0))}</span>
              <span className="hint">produtos {money(t.productsTotal)} · adicionais {money(t.extrasTotal || 0)}</span>
            </div>
            <div className="card stat">
              <span className="label">Assinantes ativos</span>
              <span className="value">{data.activeSubscribers}</span>
              <span className="hint">recorrente {money(data.mrr)}/mês</span>
            </div>
            <div className="card stat">
              <span className="label">Frequência</span>
              <span className="value">{t.attendance ?? '—'}{t.attendance != null && '%'}</span>
              <span className="hint">{t.done} cortes feitos · {t.missed} faltas</span>
            </div>
          </div>

          <div className="grid grid-chart">
            <div className="card">
              <div className="card-head">
                <h2>Faturamento com assinaturas</h2>
                <div className="legend">
                  <span><i style={{ background: '#d9ab52' }} />Recebido</span>
                  <span><i style={{ background: 'rgba(255,255,255,.16)' }} />Pendente</span>
                  <span>número no topo = total previsto</span>
                </div>
              </div>
              <RevenueChart data={data.history} />
              <div className="row wrap" style={{ gap: 16, marginTop: 10 }}>
                <span className="small muted">{monthLabel(month)}:</span>
                <span className="small">Previsto <b>{money(t.expected)}</b></span>
                <span className="small">Recebido <b className="gold">{money(t.paid)}</b></span>
                <span className="small">Pendente <b>{money(t.pending)}</b></span>
              </div>
            </div>
            <div className="card">
              <div className="card-head"><h2>Assinantes por plano</h2></div>
              <div className="stack" style={{ gap: 14 }}>
                {data.byPlan.length === 0 && <div className="empty">Nenhum assinante ativo.</div>}
                {data.byPlan.map((p) => (
                  <div key={p.name} className="col">
                    <div className="row between">
                      <span style={{ fontWeight: 600 }}>{p.name}</span>
                      <span className="small muted num">{p.count} · {money(p.revenue)}</span>
                    </div>
                    <div className="progress"><div style={{ width: `${(p.count / data.activeSubscribers) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-2">
            <DueCard due={data.due} onPaid={reload} />
            <MissedCard missed={data.missed} month={month} />
          </div>

          <div className="grid grid-2">
            <div className="card pad-0">
              <div className="card-head" style={{ padding: '16px 18px 0' }}>
                <h2>Hoje · {dateLong(todayISO())}</h2>
                <Link to="/agenda" className="btn sm">Ver agenda</Link>
              </div>
              <div className="list">
                {data.today.length === 0 && <div className="empty">Nenhum corte de assinante hoje.</div>}
                {data.today.map((a) => (
                  <button key={a.id} className="list-item" onClick={() => setOpen(a)}>
                    <div className="timebox">{a.time}</div>
                    <div className="grow">
                      <div className="ellipsis" style={{ fontWeight: 600 }}>{a.guestName || a.clientName}</div>
                      {a.guestName && <div className="tiny gold ellipsis">Convidado de {a.clientName.trim()}</div>}
                      <div className="tiny muted ellipsis">{a.serviceName || 'Serviço a definir'} · {a.barberName || 'Sem barbeiro'}</div>
                    </div>
                    <StatusBadge appt={a} />
                  </button>
                ))}
              </div>
            </div>
            <div className="card pad-0">
              <div className="card-head" style={{ padding: '16px 18px 0' }}>
                <h2>Cortes pendentes de baixa</h2>
                <span className="badge amber">{data.alerts.length}</span>
              </div>
              <div className="list">
                {data.alerts.length === 0 && <div className="empty">Tudo em dia ✔</div>}
                {data.alerts.map((a) => (
                  <button key={a.id} className="list-item" onClick={() => setOpen(a)}>
                    <Icon name="clock" />
                    <div className="grow">
                      <div className="ellipsis" style={{ fontWeight: 600 }}>{a.guestName || a.clientName}</div>
                      {a.guestName && <div className="tiny gold ellipsis">Convidado de {a.clientName.trim()}</div>}
                      <div className="tiny muted">{dateLong(a.date)} · {a.time} — marque como realizado ou falta</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
      {open && <AppointmentModal appt={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </div>
  );
}
