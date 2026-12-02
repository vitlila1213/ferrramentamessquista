import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, addDays, currentMonth, dm, money, monthLabel, parseISO, todayISO, weekStart, WEEKDAYS } from '../api.js';
import { ErrorBox, Icon, Loading, MonthPicker, PayBadge, useLoad, useToast } from '../ui.jsx';

function toCSV(report) {
  const head = ['Cliente', 'Telefone', 'Plano', 'Dia fixo', 'Horário', 'Valor assinatura', 'Cortes no mês', 'Realizados', 'Faltas', 'A realizar', 'Frequência %', 'Datas realizadas', 'Serviços', 'Produtos (R$)', 'Pagamento', 'Pago em'];
  const rows = report.rows.map((r) => [
    r.name, r.phone, r.planName, r.weekdayName, r.time, r.price.toFixed(2).replace('.', ','), r.weeks, r.done, r.missed, r.upcoming,
    r.attendance ?? '', r.datesDone.map(dm).join(' '), Object.entries(r.servicesUsed).map(([k, v]) => `${k} x${v}`).join('; '),
    r.productsTotal.toFixed(2).replace('.', ','), r.paymentStatus === 'paid' ? 'Pago' : 'Pendente', r.paidAt ? r.paidAt.slice(0, 10) : '',
  ]);
  const t = report.totals;
  rows.push(['TOTAL', '', `${t.clients} clientes`, '', '', t.expected.toFixed(2).replace('.', ','), t.weeks, t.done, t.missed, t.upcoming, t.attendance ?? '', '', '', t.productsTotal.toFixed(2).replace('.', ','), `Recebido ${t.paid.toFixed(2).replace('.', ',')}`, '']);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
}

const downloadCSV = (content, filename) => {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
};

export default function Reports() {
  const [mode, setMode] = useState(() => {
    try { return localStorage.getItem('mesquita_report_mode') || 'month'; } catch { return 'month'; }
  });
  const choose = (m) => {
    setMode(m);
    try { localStorage.setItem('mesquita_report_mode', m); } catch { /* ignore */ }
  };
  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1>Relatório de assinaturas</h1>
          <div className="sub">{mode === 'week' ? 'Cortes da semana, cliente a cliente' : 'Frequência, valores e pagamentos de cada cliente'}</div>
        </div>
        <div className="tabs no-print" style={{ flex: '0 1 240px' }}>
          <button className={mode === 'month' ? 'active' : ''} onClick={() => choose('month')}>Mensal</button>
          <button className={mode === 'week' ? 'active' : ''} onClick={() => choose('week')}>Semanal</button>
        </div>
      </div>
      {mode === 'week' ? <WeekReport /> : <MonthReport />}
    </div>
  );
}

// ---------------- semanal ----------------
const SITUATION = {
  done: { label: 'Realizado', cls: 'green' },
  missed: { label: 'Faltou', cls: 'red' },
  upcoming: { label: 'A realizar', cls: 'blue' },
};

function weekCSV(data) {
  const head = ['Data', 'Dia', 'Horário', 'Cliente', 'Telefone', 'Plano', 'Situação', 'Serviço', 'Barbeiro', 'Produtos (R$)', 'Mensalidade'];
  const rows = data.rows.map((r) => [
    dm(r.date), WEEKDAYS[parseISO(r.date).getDay()], r.time, r.clientName, r.clientPhone, r.planName, SITUATION[r.situation].label,
    r.serviceName, r.barberName, Number(r.productsTotal || 0).toFixed(2).replace('.', ','),
    r.paymentStatus === 'paid' ? 'Pago' : r.paymentStatus === 'pending' ? 'Pendente' : '—',
  ]);
  const t = data.totals;
  rows.push(['TOTAL', '', '', `${t.total} cortes`, '', '', `${t.done} realizados · ${t.missed} faltas · ${t.upcoming} a realizar`, '', '', t.productsTotal.toFixed(2).replace('.', ','), '']);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
}

function WeekReport() {
  const [start, setStart] = useState(weekStart(todayISO()));
  const [filter, setFilter] = useState('all');
  const { data, loading, error } = useLoad(() => api(`/reports/week?start=${start}`), [start]);
  const end = addDays(start, 6);
  const isCurrent = start === weekStart(todayISO());
  const rows = (data?.rows || []).filter((r) => filter === 'all' || r.situation === filter);
  const t = data?.totals;

  return (
    <>
      <div className="row wrap between no-print">
        <div className="monthpicker">
          <button className="btn ghost icon sm" onClick={() => setStart(addDays(start, -7))} aria-label="Semana anterior"><Icon name="left" /></button>
          <span>{dm(start)} a {dm(end)}</span>
          <button className="btn ghost icon sm" onClick={() => setStart(addDays(start, 7))} aria-label="Próxima semana"><Icon name="right" /></button>
        </div>
        <div className="row wrap">
          {!isCurrent && <button className="btn" onClick={() => setStart(weekStart(todayISO()))}>Semana atual</button>}
          <button className="btn" onClick={() => downloadCSV(weekCSV(data), `relatorio-semana-${start}.csv`)} disabled={!data}><Icon name="download" />CSV</button>
          <button className="btn" onClick={() => window.print()} disabled={!data}><Icon name="print" />Imprimir</button>
        </div>
      </div>
      <h2 className="print-only">Semana de {dm(start)} a {dm(end)}</h2>

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <div className="grid grid-4">
            <div className="card stat"><span className="label">Cortes na semana</span><span className="value">{t.total}</span><span className="hint">{t.upcoming} a realizar</span></div>
            <div className="card stat"><span className="label">Realizados</span><span className="value green">{t.done}</span><span className="hint">produtos {money(t.productsTotal)}</span></div>
            <div className="card stat"><span className="label">Faltas / sem baixa</span><span className="value red">{t.missed}</span><span className="hint">dias que já passaram</span></div>
            <div className="card stat"><span className="label">Frequência</span><span className="value">{t.attendance ?? '—'}{t.attendance != null && '%'}</span><span className="hint">dos cortes já vencidos</span></div>
          </div>

          <div className="card">
            <div className="daystrip" style={{ pointerEvents: 'none' }}>
              {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (
                <button key={d} className={d === todayISO() ? 'today' : ''} tabIndex={-1}>
                  <small>{WEEKDAYS[parseISO(d).getDay()].slice(0, 3)}</small>
                  <b>{parseISO(d).getDate()}</b>
                  <span className="count">{data.byDay[d] || 0}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="tabs no-print" style={{ maxWidth: 480 }}>
            {[['all', 'Todos'], ['done', 'Realizados'], ['missed', 'Faltas'], ['upcoming', 'A realizar']].map(([k, l]) => (
              <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>

          <div className="card pad-0 table-wrap hide-mobile">
            <table className="table">
              <thead>
                <tr><th>Dia</th><th>Cliente</th><th>Plano</th><th>Situação</th><th>Serviço</th><th className="right">Valor serviço</th><th>Barbeiro</th><th className="right">Extras</th><th>Mensalidade</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{WEEKDAYS[parseISO(r.date).getDay()].slice(0, 3)} {dm(r.date)} · {r.time}</td>
                    <td><Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 600 }}>{r.clientName}</Link><div className="tiny muted">{r.clientPhone}</div></td>
                    <td>{r.planName}</td>
                    <td><span className={`badge ${SITUATION[r.situation].cls}`}>{SITUATION[r.situation].label}</span></td>
                    <td>{r.serviceName || '—'}</td>
                    <td className="right num nowrap">{r.servicePrice != null && r.serviceName ? money(r.servicePrice) : '—'}</td>
                    <td>{r.barberName || '—'}</td>
                    <td className="right num nowrap">{Number(r.productsTotal) + Number(r.extrasTotal) ? money(Number(r.productsTotal) + Number(r.extrasTotal)) : '—'}</td>
                    <td><PayBadge status={r.paymentStatus} /></td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={9} className="empty">Nenhum corte nesta semana.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="stack show-mobile" style={{ display: 'none', gap: 10 }}>
            {rows.map((r) => (
              <div key={r.id} className="card">
                <div className="row between" style={{ marginBottom: 6 }}>
                  <Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 700 }}>{r.clientName}</Link>
                  <span className={`badge ${SITUATION[r.situation].cls}`}>{SITUATION[r.situation].label}</span>
                </div>
                <div className="small muted">{WEEKDAYS[parseISO(r.date).getDay()]}, {dm(r.date)} · {r.time} · {r.planName}</div>
                <div className="small muted">{r.serviceName || 'Serviço a definir'}{r.barberName ? ` · ${r.barberName}` : ''}{Number(r.productsTotal) ? ` · produtos ${money(r.productsTotal)}` : ''}</div>
              </div>
            ))}
            {rows.length === 0 && <div className="empty">Nenhum corte nesta semana.</div>}
          </div>
        </>
      )}
    </>
  );
}

// ---------------- mensal ----------------
function MonthReport() {
  const [month, setMonth] = useState(currentMonth());
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => api(`/reports?month=${month}`), [month]);
  const [payFilter, setPayFilter] = useState('all');

  const exportCSV = () => downloadCSV(toCSV(data), `relatorio-assinaturas-${month}.csv`);

  const togglePay = async (r) => {
    try {
      await api(`/payments/${r.paymentId}`, { method: 'POST', body: { status: r.paymentStatus === 'paid' ? 'pending' : 'paid', method: 'pix' } });
      toast(r.paymentStatus === 'paid' ? 'Pagamento estornado' : `Pagamento de ${r.name} registrado ✔`);
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  const rows = (data?.rows || []).filter((r) => payFilter === 'all' || r.paymentStatus === payFilter);
  const t = data?.totals;

  return (
    <>
      <div className="row wrap between no-print">
        <MonthPicker value={month} onChange={setMonth} />
        <div className="row wrap">
          <button className="btn" onClick={exportCSV} disabled={!data}><Icon name="download" />CSV</button>
          <button className="btn" onClick={() => window.print()} disabled={!data}><Icon name="print" />Imprimir</button>
        </div>
      </div>
      <h2 className="print-only">{monthLabel(month)}</h2>

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <div className="grid grid-4">
            <div className="card stat"><span className="label">Faturamento previsto</span><span className="value">{money(t.expected)}</span><span className="hint">{t.clients} assinantes</span></div>
            <div className="card stat"><span className="label">Recebido</span><span className="value gold">{money(t.paid)}</span><span className="hint">pendente {money(t.pending)}</span></div>
            <div className="card stat"><span className="label">Cortes realizados</span><span className="value green">{t.done}</span><span className="hint">de {t.weeks} no mês · {t.upcoming} a realizar</span></div>
            <div className="card stat"><span className="label">Frequência</span><span className="value">{t.attendance ?? '—'}{t.attendance != null && '%'}</span><span className="hint">{t.missed} faltas · extras {money(t.productsTotal + (t.extrasTotal || 0))}</span></div>
          </div>

          <div className="tabs no-print" style={{ maxWidth: 380 }}>
            {[['all', 'Todos'], ['paid', 'Pagos'], ['pending', 'Pendentes']].map(([k, l]) => (
              <button key={k} className={payFilter === k ? 'active' : ''} onClick={() => setPayFilter(k)}>{l}</button>
            ))}
          </div>

          {/* desktop / impressão */}
          <div className="card pad-0 table-wrap hide-mobile">
            <table className="table">
              <thead>
                <tr>
                  <th>Cliente</th><th>Plano</th><th>Dia fixo</th><th className="right">Valor</th>
                  <th className="right">Cortes</th><th className="right">Foi</th><th className="right">Faltas</th><th className="right">A fazer</th>
                  <th className="right">Freq.</th><th>Dias que foi</th><th>Serviços feitos</th><th className="right">Extras</th><th>Pagamento</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.clientId}>
                    <td><Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 600 }}>{r.name}</Link><div className="tiny muted">{r.phone}</div></td>
                    <td>{r.planName}</td>
                    <td className="nowrap">{r.weekdayName.slice(0, 3)} {r.time}</td>
                    <td className="right num nowrap">{money(r.price)}</td>
                    <td className="right num">{r.weeks}</td>
                    <td className="right num green">{r.done}</td>
                    <td className="right num red">{r.missed}</td>
                    <td className="right num">{r.upcoming}</td>
                    <td className="right num">{r.attendance ?? '—'}{r.attendance != null && '%'}</td>
                    <td className="small muted">{r.datesDone.map(dm).join(', ') || '—'}</td>
                    <td className="small">{Object.entries(r.servicesUsed).map(([k, v]) => `${k} ×${v}`).join(', ') || '—'}</td>
                    <td className="right num nowrap">{r.productsTotal + (r.extrasTotal || 0) ? money(r.productsTotal + (r.extrasTotal || 0)) : '—'}</td>
                    <td className="nowrap">
                      <button className="btn ghost sm" onClick={() => togglePay(r)} title="Alternar pago/pendente" disabled={!r.paymentId}>
                        <PayBadge status={r.paymentStatus} />
                      </button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={13} className="empty">Nenhum cliente neste mês.</td></tr>}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total ({t.clients})</td><td /><td />
                  <td className="right num nowrap">{money(t.expected)}</td>
                  <td className="right num">{t.weeks}</td><td className="right num">{t.done}</td><td className="right num">{t.missed}</td><td className="right num">{t.upcoming}</td>
                  <td className="right num">{t.attendance ?? '—'}{t.attendance != null && '%'}</td><td /><td />
                  <td className="right num nowrap">{money(t.productsTotal + (t.extrasTotal || 0))}</td>
                  <td className="nowrap">{money(t.paid)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* mobile */}
          <div className="stack show-mobile" style={{ display: 'none', gap: 10 }}>
            {rows.map((r) => (
              <div key={r.clientId} className="card">
                <div className="row between" style={{ marginBottom: 8 }}>
                  <Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 700 }} className="ellipsis">{r.name}</Link>
                  <button className="btn ghost sm" onClick={() => togglePay(r)} disabled={!r.paymentId}><PayBadge status={r.paymentStatus} /></button>
                </div>
                <div className="small muted">{r.planName} · {r.weekdayName} {r.time} · <b className="gold">{money(r.price)}</b></div>
                <div className="grid" style={{ gridTemplateColumns: 'repeat(4,1fr)', gap: 6, marginTop: 10, textAlign: 'center' }}>
                  <div><div className="num" style={{ fontWeight: 700 }}>{r.weeks}</div><div className="tiny muted">Cortes</div></div>
                  <div><div className="num green" style={{ fontWeight: 700 }}>{r.done}</div><div className="tiny muted">Foi</div></div>
                  <div><div className="num red" style={{ fontWeight: 700 }}>{r.missed}</div><div className="tiny muted">Faltas</div></div>
                  <div><div className="num" style={{ fontWeight: 700 }}>{r.attendance ?? '—'}{r.attendance != null && '%'}</div><div className="tiny muted">Freq.</div></div>
                </div>
                {r.datesDone.length > 0 && <div className="tiny muted" style={{ marginTop: 8 }}>Foi em: {r.datesDone.map(dm).join(', ')}</div>}
                {Object.keys(r.servicesUsed).length > 0 && <div className="tiny muted">Serviços: {Object.entries(r.servicesUsed).map(([k, v]) => `${k} ×${v}`).join(', ')}</div>}
                {r.productsTotal > 0 && <div className="tiny muted">Produtos: {money(r.productsTotal)}</div>}
              </div>
            ))}
            {rows.length === 0 && <div className="empty">Nenhum cliente neste mês.</div>}
          </div>
        </>
      )}
    </>
  );
}
