import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, addDays, apptWho, currentMonth, dm, money, monthLabel, parseISO, todayISO, weekStart, WEEKDAYS } from '../api.js';
import { ErrorBox, Field, Icon, Loading, MonthPicker, PayBadge, useLoad, useToast } from '../ui.jsx';
import { BarberSelect, matches, SearchInput } from '../components/Search.jsx';
import { csvNumber, downloadCSV, makeCSV } from '../csv.js';
import TeamReport from './TeamReport.jsx';
import PaymentModal from '../components/PaymentModal.jsx';
import { painelCSV, painelFilename } from '../painel.js';

const sum = (rows, key) => Math.round(rows.reduce((s, r) => s + Number(r[key] || 0), 0) * 100) / 100;
const rate = (done, missed) => (done + missed ? Math.round((done / (done + missed)) * 100) : null);
const payText = { paid: 'Pago', pending: 'Pendente' };

// Os totais são sempre das linhas que estão na tela (respeitam colaborador, pesquisa e situação).
const monthTotals = (rows) => {
  const t = { clients: rows.length };
  for (const k of ['expected', 'paid', 'weeks', 'done', 'missed', 'upcoming', 'productsTotal', 'extrasTotal']) t[k] = sum(rows, k);
  t.pending = Math.round((t.expected - t.paid) * 100) / 100;
  t.attendance = rate(t.done, t.missed);
  return t;
};
const weekTotals = (rows) => {
  const n = (s) => rows.filter((r) => r.situation === s).length;
  return {
    total: rows.length, done: n('done'), missed: n('missed'), upcoming: n('upcoming'), attendance: rate(n('done'), n('missed')),
    productsTotal: sum(rows, 'productsTotal'), extrasTotal: sum(rows, 'extrasTotal'),
  };
};

function toCSV(rows, t) {
  const head = ['Cliente', 'Telefone', 'Plano', 'Dia fixo', 'Horário', 'Valor assinatura', 'Cortes no mês', 'Realizados', 'Faltas', 'A realizar', 'Frequência %', 'Datas realizadas', 'Serviços', 'Produtos (R$)', 'Adicionais (R$)', 'Cobrado no mês', 'Recebido', 'Pagamento', 'Pago em'];
  return makeCSV(head, [
    ...rows.map((r) => [
      r.name, r.phone, r.planName, r.weekdayName, r.time, csvNumber(r.price), r.weeks, r.done, r.missed, r.upcoming, r.attendance ?? '',
      r.datesDone.map(dm).join(' '), Object.entries(r.servicesUsed).map(([k, v]) => `${k} x${v}`).join('; '),
      csvNumber(r.productsTotal), csvNumber(r.extrasTotal), csvNumber(r.expected), csvNumber(r.paid), payText[r.paymentStatus] || '—', r.paidAt ? r.paidAt.slice(0, 10) : '',
    ]),
    ['TOTAL', '', `${t.clients} clientes`, '', '', '', t.weeks, t.done, t.missed, t.upcoming, t.attendance ?? '', '', '', csvNumber(t.productsTotal), csvNumber(t.extrasTotal), csvNumber(t.expected), csvNumber(t.paid), '', ''],
  ]);
}

const readMode = () => {
  try {
    const m = localStorage.getItem('mesquita_report_mode');
    return ['month', 'week', 'team'].includes(m) ? m : 'month';
  } catch { return 'month'; }
};
const SUBTITLE = {
  month: 'Frequência, valores e pagamentos de cada cliente',
  week: 'Cortes da semana, cliente a cliente',
  team: 'O que cada colaborador fez no mês e a comissão',
};

export default function Reports() {
  const [mode, setMode] = useState(readMode);
  // colaborador, pesquisa e mês continuam iguais ao trocar de aba
  const [barber, setBarber] = useState('');
  const [query, setQuery] = useState('');
  const [month, setMonth] = useState(currentMonth());
  const choose = (m) => {
    setMode(m);
    try { localStorage.setItem('mesquita_report_mode', m); } catch { /* ignore */ }
  };
  const props = { barber, setBarber, query, month, setMonth };
  return (
    <div className="stack">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1>Relatório de assinaturas</h1>
          <div className="sub">{SUBTITLE[mode]}</div>
        </div>
        <div className="tabs no-print">
          <button className={mode === 'month' ? 'active' : ''} onClick={() => choose('month')}>Mensal</button>
          <button className={mode === 'week' ? 'active' : ''} onClick={() => choose('week')}>Semanal</button>
          <button className={mode === 'team' ? 'active' : ''} onClick={() => choose('team')}>Por colaborador</button>
        </div>
      </div>
      <div className="filters no-print">
        <SearchInput value={query} onChange={setQuery} placeholder={mode === 'team' && !barber ? 'Pesquisar colaborador' : 'Pesquisar cliente, serviço ou plano'} />
        <BarberSelect value={barber} onChange={setBarber} />
      </div>
      {mode === 'week' && <WeekReport {...props} />}
      {mode === 'month' && <MonthReport {...props} />}
      {mode === 'team' && <TeamReport {...props} />}
    </div>
  );
}

// ---------------- semanal ----------------
const SITUATION = {
  done: { label: 'Realizado', cls: 'green' },
  missed: { label: 'Faltou', cls: 'red' },
  upcoming: { label: 'A realizar', cls: 'blue' },
};
// data já passou e ninguém marcou: é "sem baixa", não falta confirmada
const situationOf = (r) => (r.situation === 'missed' && r.status === 'scheduled' ? { label: 'Sem baixa', cls: 'amber' } : SITUATION[r.situation]);

function weekCSV(rows, t) {
  const head = ['Data', 'Dia', 'Horário', 'Cliente', 'Telefone', 'Plano', 'Situação', 'Serviço', 'Adicionais', 'Colaborador', 'Valor serviço', 'Produtos (R$)', 'Adicionais (R$)', 'Mensalidade'];
  return makeCSV(head, [
    ...rows.map((r) => [
      dm(r.date), WEEKDAYS[parseISO(r.date).getDay()], r.time, apptWho(r), r.clientPhone, r.planName, situationOf(r).label,
      r.serviceName, (r.extras || []).map((x) => x.name).join(', '), r.barberName, r.serviceName ? csvNumber(r.servicePrice) : '',
      csvNumber(r.productsTotal), csvNumber(r.extrasTotal), payText[r.paymentStatus] || '—',
    ]),
    ['TOTAL', '', '', `${t.total} cortes`, '', '', `${t.done} realizados · ${t.missed} faltas · ${t.upcoming} a realizar`, '', '', '', '', csvNumber(t.productsTotal), csvNumber(t.extrasTotal), ''],
  ]);
}

function WeekReport({ barber, query }) {
  const [start, setStart] = useState(weekStart(todayISO()));
  const [filter, setFilter] = useState('all');
  const { data, loading, error } = useLoad(() => api(`/reports/week?start=${start}${barber ? `&barberId=${barber}` : ''}`), [start, barber]);
  const end = addDays(start, 6);
  const isCurrent = start === weekStart(todayISO());
  const found = (data?.rows || []).filter((r) => matches(query, r.clientName, r.guestName, r.clientPhone, r.planName, r.serviceName, r.barberName, ...(r.extras || []).map((x) => x.name)));
  const rows = found.filter((r) => filter === 'all' || r.situation === filter);
  const t = weekTotals(found);
  const byDay = found.reduce((m, r) => ({ ...m, [r.date]: (m[r.date] || 0) + 1 }), {});
  const none = query ? `Nada encontrado para “${query}” nesta semana.` : 'Nenhum corte nesta semana.';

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
          <button className="btn" onClick={() => downloadCSV(weekCSV(rows, weekTotals(rows)), `relatorio-semana-${start}.csv`)} disabled={!data}><Icon name="download" />CSV</button>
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
            <div className="card stat"><span className="label">Realizados</span><span className="value green">{t.done}</span><span className="hint">extras {money(t.productsTotal + t.extrasTotal)}</span></div>
            <div className="card stat"><span className="label">Faltas / sem baixa</span><span className="value red">{t.missed}</span><span className="hint">dias que já passaram</span></div>
            <div className="card stat"><span className="label">Frequência</span><span className="value">{t.attendance ?? '—'}{t.attendance != null && '%'}</span><span className="hint">dos cortes já vencidos</span></div>
          </div>

          <div className="card">
            <div className="daystrip" style={{ pointerEvents: 'none' }}>
              {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (
                <button key={d} className={d === todayISO() ? 'today' : ''} tabIndex={-1}>
                  <small>{WEEKDAYS[parseISO(d).getDay()].slice(0, 3)}</small>
                  <b>{parseISO(d).getDate()}</b>
                  <span className="count">{byDay[d] || 0}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="tabs no-print" style={{ maxWidth: 540 }}>
            {[['all', 'Todos'], ['done', 'Realizados'], ['missed', 'Faltas / sem baixa'], ['upcoming', 'A realizar']].map(([k, l]) => (
              <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>

          <div className="card pad-0 table-wrap hide-mobile">
            <table className="table">
              <thead>
                <tr><th>Dia</th><th>Cliente</th><th>Plano</th><th>Situação</th><th>Serviço</th><th className="right">Valor serviço</th><th>Colaborador</th><th className="right">Extras</th><th>Mensalidade</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{WEEKDAYS[parseISO(r.date).getDay()].slice(0, 3)} {dm(r.date)} · {r.time}</td>
                    <td><Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 600 }}>{apptWho(r)}</Link><div className="tiny muted">{r.clientPhone}</div></td>
                    <td>{r.planName}</td>
                    <td><span className={`badge ${situationOf(r).cls}`}>{situationOf(r).label}</span></td>
                    <td>{r.serviceName || '—'}{r.extras?.length > 0 && <div className="tiny muted">+ {r.extras.map((x) => x.name).join(', ')}</div>}</td>
                    <td className="right num nowrap">{r.servicePrice != null && r.serviceName ? money(r.servicePrice) : '—'}</td>
                    <td>{r.barberName || '—'}</td>
                    <td className="right num nowrap">{Number(r.productsTotal) + Number(r.extrasTotal) ? money(Number(r.productsTotal) + Number(r.extrasTotal)) : '—'}</td>
                    <td><PayBadge status={r.paymentStatus} /></td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={9} className="empty">{none}</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="stack show-mobile" style={{ display: 'none', gap: 10 }}>
            {rows.map((r) => (
              <div key={r.id} className="card">
                <div className="row between" style={{ marginBottom: 6 }}>
                  <Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 700 }}>{apptWho(r)}</Link>
                  <span className={`badge ${situationOf(r).cls}`}>{situationOf(r).label}</span>
                </div>
                <div className="small muted">{WEEKDAYS[parseISO(r.date).getDay()]}, {dm(r.date)} · {r.time} · {r.planName}</div>
                <div className="small muted">{r.serviceName || 'Serviço a definir'}{r.barberName ? ` · ${r.barberName}` : ''}{Number(r.productsTotal) ? ` · produtos ${money(r.productsTotal)}` : ''}</div>
              </div>
            ))}
            {rows.length === 0 && <div className="empty">{none}</div>}
          </div>
        </>
      )}
    </>
  );
}

// ---------------- Painel Mesquita (período livre) ----------------
function PainelExport() {
  const toast = useToast();
  const [from, setFrom] = useState(() => `${todayISO().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayISO);
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const data = await api(`/reports/painel?from=${from}&to=${to}`);
      downloadCSV(painelCSV(data), painelFilename(from, to));
      toast(`Arquivo gerado: ${data.cuts.length} atendimentos, ${data.payments.length} pagamentos, ${data.subscriptions.length} assinaturas`);
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="card no-print">
      <h3 style={{ marginBottom: 4 }}>Relatório completo por período (Painel Mesquita)</h3>
      <p className="tiny muted" style={{ marginBottom: 12 }}>Cortes, pagamentos e assinaturas do período num arquivo só, para subir no painel de métricas.</p>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <Field label="Data inicial"><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Data final"><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <button className="btn primary" onClick={download} disabled={busy || !from || !to}><Icon name="download" />{busy ? 'Gerando…' : 'Baixar CSV'}</button>
      </div>
    </div>
  );
}

// ---------------- mensal ----------------
function MonthReport({ barber, query, month, setMonth }) {
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => api(`/reports?month=${month}${barber ? `&barberId=${barber}` : ''}`), [month, barber]);
  const [payFilter, setPayFilter] = useState('all');
  const [payment, setPayment] = useState(null);

  const exportCSV = () => downloadCSV(toCSV(rows, t), `relatorio-assinaturas-${month}.csv`);

  const togglePay = async (r) => {
    if (r.paymentStatus !== 'paid') return setPayment({ paymentId: r.paymentId, name: r.name, label: `Mensalidade ${monthLabel(month)}` });
    try {
      await api(`/payments/${r.paymentId}`, { method: 'POST', body: { status: 'pending' } });
      toast('Pagamento estornado');
      reload();
    } catch (e) { toast(e.message, 'error'); }
  };

  const rows = useMemo(
    () => (data?.rows || []).filter((r) => (payFilter === 'all' || r.paymentStatus === payFilter)
      && matches(query, r.name, r.phone, r.planName, r.weekdayName, ...Object.keys(r.servicesUsed))),
    [data, payFilter, query]
  );
  const t = monthTotals(rows);
  const none = query ? `Nada encontrado para “${query}” em ${monthLabel(month).toLowerCase()}.` : 'Nenhum cliente neste mês.';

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
      <PainelExport />
      {payment && <PaymentModal payment={payment} onClose={() => setPayment(null)} onSaved={reload} />}

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <div className="grid grid-4">
            <div className="card stat"><span className="label">Faturamento previsto</span><span className="value">{money(t.expected)}</span><span className="hint">{t.clients} assinantes</span></div>
            <div className="card stat"><span className="label">Recebido</span><span className="value gold">{money(t.paid)}</span><span className="hint">pendente {money(t.pending)}</span></div>
            <div className="card stat"><span className="label">Cortes realizados</span><span className="value green">{t.done}</span><span className="hint">de {t.weeks} no mês · {t.upcoming} a realizar</span></div>
            <div className="card stat"><span className="label">Frequência</span><span className="value">{t.attendance ?? '—'}{t.attendance != null && '%'}</span><span className="hint">{t.missed} faltas / sem baixa · extras {money(t.productsTotal + (t.extrasTotal || 0))}</span></div>
          </div>

          {barber && <div className="alert blue small">Cortes, serviços e extras são só deste colaborador. “Previsto” e “Recebido” são as mensalidades dos clientes que ele atende no mês, não o ganho dele (veja em “Por colaborador”).</div>}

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
                  <th className="right">Cortes</th><th className="right">Foi</th><th className="right" title="Faltas marcadas e cortes passados sem baixa">Faltas / sem baixa</th><th className="right">A fazer</th>
                  <th className="right">Freq.</th><th>Dias que foi</th><th>Serviços feitos</th><th className="right">Extras</th><th>Pagamento</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.clientId}>
                    <td><Link to={`/clientes/${r.clientId}`} style={{ fontWeight: 600 }}>{r.name}</Link><div className="tiny muted">{r.phone}</div>{r.guestCuts > 0 && <div className="tiny gold">{r.guestCuts} com convidado</div>}</td>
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
                {rows.length === 0 && <tr><td colSpan={13} className="empty">{none}</td></tr>}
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
                  <div><div className="num red" style={{ fontWeight: 700 }}>{r.missed}</div><div className="tiny muted">Faltas/s. baixa</div></div>
                  <div><div className="num" style={{ fontWeight: 700 }}>{r.attendance ?? '—'}{r.attendance != null && '%'}</div><div className="tiny muted">Freq.</div></div>
                </div>
                {r.guestCuts > 0 && <div className="tiny gold" style={{ marginTop: 8 }}>{r.guestCuts} corte{r.guestCuts === 1 ? '' : 's'} com convidado</div>}
                {r.datesDone.length > 0 && <div className="tiny muted" style={{ marginTop: 8 }}>Foi em: {r.datesDone.map(dm).join(', ')}</div>}
                {Object.keys(r.servicesUsed).length > 0 && <div className="tiny muted">Serviços: {Object.entries(r.servicesUsed).map(([k, v]) => `${k} ×${v}`).join(', ')}</div>}
                {r.productsTotal + (r.extrasTotal || 0) > 0 && <div className="tiny muted">Extras: {money(r.productsTotal + (r.extrasTotal || 0))}</div>}
              </div>
            ))}
            {rows.length === 0 && <div className="empty">{none}</div>}
          </div>
        </>
      )}
    </>
  );
}
