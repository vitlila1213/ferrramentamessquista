import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, currentMonth, dm, money, monthLabel } from '../api.js';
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

export default function Reports() {
  const [month, setMonth] = useState(currentMonth());
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => api(`/reports?month=${month}`), [month]);
  const [payFilter, setPayFilter] = useState('all');

  const exportCSV = () => {
    const blob = new Blob([toCSV(data)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `relatorio-assinaturas-${month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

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
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Relatório de assinaturas</h1>
          <div className="sub">Frequência, valores e pagamentos de cada cliente</div>
        </div>
        <div className="row wrap no-print">
          <MonthPicker value={month} onChange={setMonth} />
          <button className="btn" onClick={exportCSV} disabled={!data}><Icon name="download" />CSV</button>
          <button className="btn" onClick={() => window.print()} disabled={!data}><Icon name="print" />Imprimir</button>
        </div>
      </div>

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <h2 className="show-mobile" style={{ display: 'none' }}>{monthLabel(month)}</h2>
          <div className="grid grid-4">
            <div className="card stat"><span className="label">Faturamento previsto</span><span className="value">{money(t.expected)}</span><span className="hint">{t.clients} assinantes</span></div>
            <div className="card stat"><span className="label">Recebido</span><span className="value gold">{money(t.paid)}</span><span className="hint">pendente {money(t.pending)}</span></div>
            <div className="card stat"><span className="label">Cortes realizados</span><span className="value green">{t.done}</span><span className="hint">de {t.weeks} no mês · {t.upcoming} a realizar</span></div>
            <div className="card stat"><span className="label">Frequência</span><span className="value">{t.attendance ?? '—'}{t.attendance != null && '%'}</span><span className="hint">{t.missed} faltas · produtos {money(t.productsTotal)}</span></div>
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
                  <th className="right">Freq.</th><th>Dias que foi</th><th className="right">Produtos</th><th>Pagamento</th>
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
                    <td className="right num nowrap">{r.productsTotal ? money(r.productsTotal) : '—'}</td>
                    <td className="nowrap">
                      <button className="btn ghost sm" onClick={() => togglePay(r)} title="Alternar pago/pendente" disabled={!r.paymentId}>
                        <PayBadge status={r.paymentStatus} />
                      </button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={12} className="empty">Nenhum cliente neste mês.</td></tr>}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total ({t.clients})</td><td /><td />
                  <td className="right num nowrap">{money(t.expected)}</td>
                  <td className="right num">{t.weeks}</td><td className="right num">{t.done}</td><td className="right num">{t.missed}</td><td className="right num">{t.upcoming}</td>
                  <td className="right num">{t.attendance ?? '—'}{t.attendance != null && '%'}</td><td />
                  <td className="right num nowrap">{money(t.productsTotal)}</td>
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
                {r.productsTotal > 0 && <div className="tiny muted">Produtos: {money(r.productsTotal)}</div>}
              </div>
            ))}
            {rows.length === 0 && <div className="empty">Nenhum cliente neste mês.</div>}
          </div>
        </>
      )}
    </div>
  );
}
