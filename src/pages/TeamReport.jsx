import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, apptStatus, apptWho, dm, money, monthLabel, parseISO, STATUS, WEEKDAYS } from '../api.js';
import { ErrorBox, Icon, Loading, MonthPicker, useLoad } from '../ui.jsx';
import { matches } from '../components/Search.jsx';
import { csvNumber, downloadCSV, makeCSV } from '../csv.js';

const pctText = (v) => (v == null ? 'sem comissão' : `${String(v).replace('.', ',')}%`);
const sumOf = (list, key) => Math.round(list.reduce((s, x) => s + Number(x[key] || 0), 0) * 100) / 100;

/** Relatório do que cada colaborador fez no mês, com a mesma conta de "Meus ganhos". */
export default function TeamReport({ barber, setBarber, query, month, setMonth }) {
  const { data, loading, error } = useLoad(
    () => api(`/reports/team?month=${month}${barber ? `&barberId=${barber}` : ''}`),
    [month, barber]
  );
  const [situation, setSituation] = useState('done');
  const person = barber ? data?.people.find((p) => p.id === barber) : null;

  const people = (data?.people || []).filter((p) => matches(query, p.name));
  const cuts = (data?.cuts || []).filter((c) => {
    const st = apptStatus(c);
    if (situation !== 'all' && st !== situation) return false;
    return matches(query, c.clientName, c.guestName, c.serviceName, ...c.extras, dm(c.date));
  });

  const exportCSV = () => {
    if (barber) {
      const rows = cuts.map((c) => [
        dm(c.date), WEEKDAYS[parseISO(c.date).getDay()], c.time, apptWho(c), STATUS[apptStatus(c)].label, c.serviceName, c.extras.join(', '),
        csvNumber(c.servicePrice), csvNumber(c.extrasTotal), csvNumber(c.commission),
      ]);
      const done = cuts.filter((c) => c.status === 'done');
      rows.push(['TOTAL', '', '', `${cuts.length} cortes`, '', '', '', csvNumber(sumOf(done, 'servicePrice')), csvNumber(sumOf(done, 'extrasTotal')), csvNumber(sumOf(done, 'commission'))]);
      downloadCSV(
        makeCSV(['Data', 'Dia', 'Horário', 'Cliente', 'Situação', 'Serviço', 'Adicionais', 'Valor serviço', 'Valor adicionais', 'Comissão'], rows),
        `colaborador-${(person?.name || 'cortes').trim().replace(/\s+/g, '-').toLowerCase()}-${month}.csv`
      );
    } else {
      downloadCSV(
        makeCSV(
          ['Colaborador', 'Realizados', 'Faltas', 'Sem baixa', 'A realizar', 'Clientes', 'Valor serviços', 'Adicionais', 'Produtos', 'Comissão %', 'Comissão'],
          people.map((p) => [p.name, p.done, p.missed, p.unmarked, p.upcoming, p.clients, csvNumber(p.servicesValue), csvNumber(p.extrasValue), csvNumber(p.productsValue), p.commissionPercent ?? '', csvNumber(p.commission)])
        ),
        `colaboradores-${month}.csv`
      );
    }
  };

  return (
    <>
      <div className="row wrap between no-print">
        <MonthPicker value={month} onChange={setMonth} />
        <div className="row wrap">
          <button className="btn" onClick={exportCSV} disabled={!data}><Icon name="download" />CSV</button>
          <button className="btn" onClick={() => window.print()} disabled={!data}><Icon name="print" />Imprimir</button>
        </div>
      </div>
      <h2 className="print-only">{person ? `${person.name.trim()} · ` : 'Por colaborador · '}{monthLabel(month)}</h2>

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}

      {data && !barber && (
        <>
          <div className="card pad-0">
            <div className="list">
              {people.length === 0 && <div className="empty">{query ? `Nenhum colaborador encontrado para “${query}”.` : 'Nenhum corte neste mês.'}</div>}
              {people.map((p) => (
                <button key={p.id} className="list-item" onClick={() => setBarber(p.id)}>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{p.name}</div>
                    <div className="tiny muted">
                      {p.done} realizado{p.done === 1 ? '' : 's'} · {p.missed} falta{p.missed === 1 ? '' : 's'} · {p.unmarked} sem baixa · {p.upcoming} a realizar · {p.clients} cliente{p.clients === 1 ? '' : 's'}
                    </div>
                    {p.withoutService > 0 && <div className="tiny" style={{ color: 'var(--amber)' }}>{p.withoutService} corte{p.withoutService === 1 ? '' : 's'} sem serviço informado (não gera{p.withoutService === 1 ? '' : 'm'} comissão)</div>}
                  </div>
                  <div className="right">
                    <div className="num gold" style={{ fontWeight: 700 }}>{p.commission == null ? '—' : money(p.commission)}</div>
                    <div className="tiny muted">{p.commissionPercent == null ? 'sem comissão' : `${pctText(p.commissionPercent)} de ${money(p.servicesValue + p.extrasValue)}`}</div>
                  </div>
                  <Icon name="right" />
                </button>
              ))}
            </div>
          </div>
          {data.noBarber > 0 && <div className="alert">{data.noBarber} corte{data.noBarber === 1 ? '' : 's'} do mês sem colaborador definido não entra{data.noBarber === 1 ? '' : 'm'} nesta lista.</div>}
          <p className="tiny faint">Toque num colaborador para ver corte por corte. A comissão é a mesma que ele vê em “Meus ganhos”.</p>
        </>
      )}

      {data && barber && !person && <div className="empty">Este colaborador não tem cortes em {monthLabel(month).toLowerCase()}.</div>}

      {data && person && (
        <>
          <div className="row wrap between">
            <h2>{person.name}</h2>
            <button className="btn sm no-print" onClick={() => setBarber('')}><Icon name="left" />Todos</button>
          </div>
          <div className="grid grid-4">
            <div className="card stat"><span className="label">Cortes realizados</span><span className="value green">{person.done}</span><span className="hint">{person.clients} cliente{person.clients === 1 ? '' : 's'} · {person.upcoming} a realizar</span></div>
            <div className="card stat"><span className="label">Valor dos serviços</span><span className="value">{money(person.servicesValue + person.extrasValue)}</span><span className="hint">adicionais {money(person.extrasValue)}</span></div>
            <div className="card stat"><span className="label">Comissão</span><span className="value gold">{person.commission == null ? '—' : money(person.commission)}</span><span className="hint">{pctText(person.commissionPercent)}</span></div>
            <div className="card stat"><span className="label">Faltas</span><span className="value red">{person.missed}</span><span className="hint">{person.unmarked} sem baixa</span></div>
          </div>
          {person.withoutService > 0 && (
            <div className="alert">{person.withoutService} corte{person.withoutService === 1 ? '' : 's'} realizado{person.withoutService === 1 ? '' : 's'} sem serviço informado: entra{person.withoutService === 1 ? '' : 'm'} com R$ 0,00 na comissão. Abra o corte na Agenda e escolha o serviço.</div>
          )}
          <div className="tabs no-print" style={{ maxWidth: 560 }}>
            {[['done', 'Realizados'], ['missed', 'Faltas'], ['late', 'Sem baixa'], ['scheduled', 'A realizar'], ['all', 'Todos']].map(([k, l]) => (
              <button key={k} className={situation === k ? 'active' : ''} onClick={() => setSituation(k)}>{l}</button>
            ))}
          </div>
          <div className="card pad-0">
            <div className="list">
              {cuts.length === 0 && <div className="empty">{query ? `Nada encontrado para “${query}”.` : 'Nenhum corte nesta situação.'}</div>}
              {cuts.map((c) => {
                const st = STATUS[apptStatus(c)];
                return (
                  <div key={c.id} className="list-item">
                    <div className="timebox">{dm(c.date)}<small>{c.time}</small></div>
                    <div className="grow">
                      <Link to={`/clientes/${c.clientId}`} style={{ fontWeight: 600 }}>{apptWho(c)}</Link>
                      <div className="tiny muted">
                        {c.serviceName || 'Serviço não informado'}{c.extras.length ? ` + ${c.extras.join(', ')}` : ''}
                        {c.status === 'done' && (c.serviceName || c.extras.length) ? ` · ${money(Number(c.servicePrice || 0) + Number(c.extrasTotal || 0))}` : ''}
                      </div>
                    </div>
                    {c.commission != null && <span className="num gold" style={{ fontWeight: 700 }}>{money(c.commission)}</span>}
                    <span className={`badge ${st.cls}`}>{st.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </>
  );
}
