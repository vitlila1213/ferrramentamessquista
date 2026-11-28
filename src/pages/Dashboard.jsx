import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, currentMonth, money, monthShort, monthLabel, dateLong, todayISO } from '../api.js';
import { ErrorBox, Icon, Loading, MonthPicker, StatusBadge, useLoad } from '../ui.jsx';
import AppointmentModal from '../components/AppointmentModal.jsx';

function RevenueChart({ data }) {
  const W = 620, H = 230, padL = 8, padB = 28, padT = 26;
  const max = Math.max(1, ...data.map((d) => d.paid + d.pending));
  const bw = (W - padL * 2) / data.length;
  const scale = (v) => (v / max) * (H - padB - padT);
  const short = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace('.', ',')}k` : Math.round(v).toString());
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Faturamento de assinaturas por mês">
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line key={f} x1={padL} x2={W - padL} y1={H - padB - f * (H - padB - padT)} y2={H - padB - f * (H - padB - padT)} stroke="#2e2e34" strokeDasharray="3 4" />
      ))}
      {data.map((d, i) => {
        const x = padL + i * bw + bw * 0.22;
        const w = bw * 0.56;
        const hp = scale(d.paid);
        const hq = scale(d.pending);
        const yPaid = H - padB - hp;
        const last = i === data.length - 1;
        return (
          <g key={d.month}>
            <title>{`${monthLabel(d.month)}: recebido ${money(d.paid)} · pendente ${money(d.pending)}`}</title>
            {hq > 0 && <rect x={x} y={yPaid - hq} width={w} height={hq} rx="4" fill="#3a3a41" />}
            {hp > 0 && <rect x={x} y={yPaid} width={w} height={hp} rx="4" fill={last ? '#e8c47a' : '#d4a64a'} />}
            <text x={x + w / 2} y={yPaid - hq - 7} textAnchor="middle" fontSize="12" fill="#f4f4f5" fontWeight="600">{short(d.paid)}</text>
            <text x={x + w / 2} y={H - 8} textAnchor="middle" fontSize="12" fill="#a1a1aa">{monthShort(d.month)}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default function Dashboard() {
  const [month, setMonth] = useState(currentMonth());
  const { data, loading, error, reload } = useLoad(() => api(`/dashboard?month=${month}`), [month]);
  const [open, setOpen] = useState(null);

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
          <div className="grid grid-4">
            <div className="card stat">
              <span className="label">Recebido no mês</span>
              <span className="value gold">{money(data.totals.paid)}</span>
              <span className="hint">de {money(data.totals.expected)} previstos</span>
            </div>
            <div className="card stat">
              <span className="label">A receber</span>
              <span className="value">{money(data.totals.pending)}</span>
              <span className="hint">cobranças pendentes</span>
            </div>
            <div className="card stat">
              <span className="label">Assinantes ativos</span>
              <span className="value">{data.activeSubscribers}</span>
              <span className="hint">receita recorrente {money(data.mrr)}/mês</span>
            </div>
            <div className="card stat">
              <span className="label">Frequência</span>
              <span className="value">{data.totals.attendance ?? '—'}{data.totals.attendance != null && '%'}</span>
              <span className="hint">{data.totals.done} cortes feitos · {data.totals.missed} faltas</span>
            </div>
          </div>

          <div className="grid grid-chart">
            <div className="card">
              <div className="card-head">
                <h2>Faturamento com assinaturas</h2>
                <div className="legend"><span><i style={{ background: '#d4a64a' }} />Recebido</span><span><i style={{ background: '#3a3a41' }} />Pendente</span></div>
              </div>
              <RevenueChart data={data.history} />
              {data.totals.productsTotal > 0 && (
                <p className="small muted" style={{ marginTop: 8 }}>+ {money(data.totals.productsTotal)} em produtos vendidos para assinantes em {monthLabel(month)}.</p>
              )}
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
            <div className="card pad-0">
              <div className="card-head" style={{ padding: '16px 16px 0' }}>
                <h2>Hoje · {dateLong(todayISO())}</h2>
                <Link to="/agenda" className="btn sm">Ver agenda</Link>
              </div>
              <div className="list">
                {data.today.length === 0 && <div className="empty">Nenhum corte de assinante hoje.</div>}
                {data.today.map((a) => (
                  <button key={a.id} className="list-item" onClick={() => setOpen(a)}>
                    <div className="timebox">{a.time}</div>
                    <div className="grow">
                      <div className="ellipsis" style={{ fontWeight: 600 }}>{a.clientName}</div>
                      <div className="tiny muted ellipsis">{a.serviceName || 'Serviço a definir'} · {a.barberName || 'Sem barbeiro'}</div>
                    </div>
                    <StatusBadge appt={a} />
                  </button>
                ))}
              </div>
            </div>
            <div className="card pad-0">
              <div className="card-head" style={{ padding: '16px 16px 0' }}>
                <h2>Cortes pendentes de baixa</h2>
                <span className="badge amber">{data.alerts.length}</span>
              </div>
              <div className="list">
                {data.alerts.length === 0 && <div className="empty">Tudo em dia ✔</div>}
                {data.alerts.map((a) => (
                  <button key={a.id} className="list-item" onClick={() => setOpen(a)}>
                    <Icon name="clock" />
                    <div className="grow">
                      <div className="ellipsis" style={{ fontWeight: 600 }}>{a.clientName}</div>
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
