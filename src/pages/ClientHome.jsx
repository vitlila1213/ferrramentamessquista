import { useState } from 'react';
import { api, currentMonth, dateLong, dm, money, monthLabel, parseISO, todayISO, WEEKDAYS } from '../api.js';
import { ErrorBox, Icon, Loading, MonthPicker, PayBadge, useLoad } from '../ui.jsx';
import WeekCards from '../components/WeekCards.jsx';
import PushCard from '../components/PushCard.jsx';

const when = (date) => {
  const diff = Math.round((parseISO(date) - parseISO(todayISO())) / 86400000);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Amanhã';
  return `Em ${diff} dias`;
};

export default function ClientHome() {
  const [month, setMonth] = useState(currentMonth());
  const { data, loading, error } = useLoad(() => api(`/me/overview?month=${month}`), [month]);

  if (error) return <ErrorBox error={error} />;
  if (loading && !data) return <Loading />;
  const { client, weeks, payment, history } = data;
  const sub = client.subscription;
  const next = client.nextAppointment;
  const inMonth = weeks.map((w) => w.appointment).filter((a) => a && a.date.startsWith(month));
  const done = inMonth.filter((a) => a.status === 'done').length;

  return (
    <div className="stack">
      <div>
        <h1>Olá, {client.name.split(' ')[0]} 👋</h1>
        <div className="sub muted">Seu clube de assinatura na Barbearia Mesquita</div>
        <div className="tiny faint" style={{ marginTop: 2 }}>Conta: {client.email || client.phone}</div>
      </div>

      {next ? (
        <div className="hero">
          <div className="small gold" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em' }}>{next.guestName ? `Corte de ${next.guestName}` : 'Próximo corte'} · {when(next.date)}</div>
          <div className="big">{dateLong(next.date)}</div>
          <div className="row wrap" style={{ gap: 14 }}>
            <span className="row" style={{ gap: 6 }}><Icon name="clock" size={16} />{next.time}</span>
            {sub?.barberName && <span className="row" style={{ gap: 6 }}><Icon name="scissors" size={16} />{sub.barberName}</span>}
          </div>
        </div>
      ) : (
        <div className="card">
          <h2>Nenhum corte agendado</h2>
          <p className="small muted" style={{ marginTop: 4 }}>{sub?.status === 'paused' ? 'Sua assinatura está pausada.' : 'Fale com a barbearia para agendar.'}</p>
        </div>
      )}

      {!client.pushEnabled && <PushCard />}

      {sub && (
        <div className="card">
          <div className="row between wrap">
            <div>
              <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '.05em' }}>Seu plano</div>
              <h2 style={{ marginTop: 2 }}>{sub.planName}</h2>
              <div className="small muted">Toda {WEEKDAYS[sub.weekday].toLowerCase()} às {sub.time}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="gold" style={{ fontSize: 20, fontWeight: 700 }}>{money(sub.price)}<span className="small muted">/mês</span></div>
              <div style={{ marginTop: 4 }}>{payment ? <PayBadge status={payment.status} /> : null}</div>
            </div>
          </div>
          {client.nextDue && (client.nextDue.overdue || client.nextDue.daysLeft <= 7) && (
            <div className={`alert ${client.nextDue.overdue ? 'red' : ''}`} style={{ marginTop: 12 }}>
              {client.nextDue.overdue
                ? `Sua mensalidade venceu em ${dm(client.nextDue.dueDate)}. Renove na barbearia para continuar com seus cortes.`
                : `Sua assinatura vence ${client.nextDue.daysLeft === 0 ? 'hoje' : `em ${client.nextDue.daysLeft} dia${client.nextDue.daysLeft > 1 ? 's' : ''} (${dm(client.nextDue.dueDate)})`}. Renove para garantir seus cortes da semana ✂️`}
            </div>
          )}
          {client.cycle && sub.billingMode === 'package' && (
            <div style={{ marginTop: 12 }}>
              <div className="row between small">
                <span>Seu pacote: <b>{client.cycle.used} de {client.cycle.size}</b> cortes usados</span>
                {client.cycle.nextRenewal && <span className="muted">renova em {dm(client.cycle.nextRenewal)}</span>}
              </div>
              <div className="progress" style={{ marginTop: 6 }}><div style={{ width: `${Math.min(100, (client.cycle.used / client.cycle.size) * 100)}%` }} /></div>
            </div>
          )}
          {sub.billingMode !== 'package' && sub.dueDay && <div className="tiny faint" style={{ marginTop: 8 }}>Vencimento todo dia {sub.dueDay}.</div>}
        </div>
      )}

      <div className="page-head" style={{ marginBottom: 0 }}>
        <h2>Meus cortes no mês</h2>
        <MonthPicker value={month} onChange={setMonth} />
      </div>
      <div className="card stack" style={{ gap: 12 }}>
        <div className="row between small">
          <span>{done} de {inMonth.length} cortes realizados em {monthLabel(month)}</span>
          <b className="gold">{inMonth.length ? Math.round((done / inMonth.length) * 100) : 0}%</b>
        </div>
        <div className="progress"><div style={{ width: `${inMonth.length ? (done / inMonth.length) * 100 : 0}%` }} /></div>
        <WeekCards weeks={weeks} />
        <p className="tiny faint">Seu corte é 1 vez por semana. Precisa mudar o dia ou não vai poder vir? Avise a barbearia com antecedência para remarcar. Quer levar um parente ou amigo? Dá para usar um dos seus cortes com ele, e sai do seu total.</p>
      </div>

      {history.length > 0 && (
        <div className="card pad-0">
          <div style={{ padding: '16px 16px 4px' }}><h2>Histórico</h2></div>
          <div className="list">
            {history.map((a) => (
              <div key={a.id} className="list-item">
                <div className="timebox">{dm(a.date)}</div>
                <div className="grow">
                  <div className="ellipsis" style={{ fontWeight: 600 }}>{a.serviceName || 'Corte'}{a.guestName ? ` · para ${a.guestName}` : ''}</div>
                  <div className="tiny muted">{a.barberName || ''}</div>
                </div>
                <span className="badge green">Realizado</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {client.pushEnabled && <PushCard compact />}
    </div>
  );
}
