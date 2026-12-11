import { useState } from 'react';
import { api, apptWho, currentMonth, dm, money, monthLabel, WEEKDAYS } from '../api.js';
import { ErrorBox, Loading, MonthPicker, useLoad } from '../ui.jsx';
import { matches, SearchInput } from '../components/Search.jsx';

/** Barbeiro: quanto já ganhou de comissão no mês com os cortes de assinatura. */
export default function Earnings() {
  const [month, setMonth] = useState(currentMonth());
  const { data, loading, error } = useLoad(() => api(`/me/earnings?month=${month}`), [month]);
  const [query, setQuery] = useState('');
  const pct = data?.commissionPercent;
  const rows = (data?.rows || []).filter((r) => matches(query, r.clientName, r.guestName, r.serviceName, ...(r.extras || []), dm(r.date)));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Meus ganhos</h1>
          <div className="sub">Sua comissão com os cortes de assinatura</div>
        </div>
        <MonthPicker value={month} onChange={setMonth} />
      </div>

      {error && <ErrorBox error={error} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          {pct == null ? (
            <div className="alert">Sua comissão ainda não foi definida. Peça ao administrador para cadastrar sua porcentagem em Equipe.</div>
          ) : (
            <div className="hero">
              <div className="small gold" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em' }}>
                Você ganhou em {monthLabel(month).toLowerCase()}
              </div>
              <div className="big">{money(data.earnings)}</div>
              <div className="small muted">
                {data.cuts} corte{data.cuts === 1 ? '' : 's'} realizado{data.cuts === 1 ? '' : 's'} · comissão de {String(pct).replace('.', ',')}%
                {data.upcoming > 0 && ` · ${data.upcoming} ainda agendado${data.upcoming === 1 ? '' : 's'} no mês`}
              </div>
            </div>
          )}

          <SearchInput value={query} onChange={setQuery} placeholder="Pesquisar cliente, serviço ou data" />
          <div className="card pad-0">
            <div style={{ padding: '16px 18px 4px' }}><h2>Cortes que contaram</h2></div>
            <div className="list">
              {rows.length === 0 && <div className="empty">{query ? `Nada encontrado para “${query}”.` : 'Nenhum corte realizado neste mês ainda.'}</div>}
              {rows.map((r) => (
                <div key={r.id} className="list-item">
                  <div className="timebox">{dm(r.date)}</div>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{apptWho(r)}</div>
                    <div className="tiny muted">{WEEKDAYS[new Date(`${r.date}T12:00`).getDay()]} · {r.time} · {r.serviceName}{r.extras?.length ? ` + ${r.extras.join(', ')}` : ''}</div>
                  </div>
                  {r.commission != null && <span className="num gold" style={{ fontWeight: 700 }}>+ {money(r.commission)}</span>}
                </div>
              ))}
            </div>
          </div>
          <p className="tiny faint">Conta só os cortes marcados como realizados na sua agenda. O valor é a sua porcentagem sobre o serviço de cada corte e os adicionais que você fez.</p>
        </>
      )}
    </div>
  );
}
