import { useState } from 'react';
import { api, addDays, dateLong, dm, parseISO, todayISO } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, Field, Loading, Modal, TimeSelect, useLoad, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';

const RELATIONS = ['Filho(a)', 'Pai / Mãe', 'Irmão / Irmã', 'Outro parente', 'Amigo(a)'];

/**
 * O cliente corta 1 vez por semana, mas pode usar outro corte do saldo com um parente ou amigo.
 * Cada convidado desconta 1 corte do pacote (ou do mês, para quem paga por mês).
 */
export default function GuestCutModal({ client, date, onClose, onSaved }) {
  const { data, error } = useLoad(() => api(`/clients/${client.id}/guest-balance`), [client.id]);
  const name = client.name.trim();
  if (error || !data) {
    return <Modal title="Corte com parente ou amigo" onClose={onClose}>{error ? <ErrorBox error={error} /> : <Loading />}</Modal>;
  }
  if (!data.available.length) {
    return (
      <Modal title="Corte com parente ou amigo" onClose={onClose} footer={<button className="btn" onClick={onClose}>Entendi</button>}>
        <div className="alert">
          {name} já usou {data.used} de {data.size} cortes ({data.label}) e não tem corte sobrando.
          {data.billingMode === 'package' ? ' Para usar com um convidado, renove o pacote primeiro.' : ' Os próximos são liberados no vencimento.'}
        </div>
      </Modal>
    );
  }
  return <GuestForm client={client} name={name} balance={data} date={date} onClose={onClose} onSaved={onSaved} />;
}

function GuestForm({ client, name, balance, date: wanted, onClose, onSaved }) {
  const { user } = useAuth();
  const toast = useToast();
  const { services, barbers, closedWeekdays } = useCatalog();
  const isAdmin = user.role === 'admin';
  const t = todayISO();

  const days = [];
  for (let d = balance.start; d <= balance.end; d = addDays(d, 1)) {
    if (!closedWeekdays.includes(parseISO(d).getDay())) days.push(d);
  }
  const firstChoice = [wanted, t].find((d) => d && days.includes(d)) || days.find((d) => d >= t) || days[0];
  const [f, setF] = useState({
    guestName: '',
    relation: '',
    date: firstChoice,
    time: balance.time || '09:00',
    serviceId: balance.serviceId || '',
    barberId: balance.barberId || '',
    takeId: balance.available.at(-1).id,
    status: 'scheduled',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const taken = balance.available.find((c) => c.id === f.takeId) || balance.available.at(-1);
  const left = balance.available.length - 1;
  const canBeDone = f.date <= t;
  const status = canBeDone ? f.status : 'scheduled';

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/clients/${client.id}/guest-cuts`, { method: 'POST', body: { ...f, takeId: taken.id, status } });
      toast(`Corte de ${f.guestName.trim()} registrado. ${r.remaining === 1 ? 'Resta 1 corte' : `Restam ${r.remaining} cortes`} de ${name}.`);
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Corte com parente ou amigo"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" form="guest-form" disabled={busy}>{busy ? 'Salvando…' : 'Usar 1 corte'}</button>
        </>
      }
    >
      <form id="guest-form" className="stack" onSubmit={submit}>
        <p className="small muted">
          Sai do saldo de <b style={{ color: 'var(--text)' }}>{name}</b>: {balance.used} de {balance.size} cortes usados ({balance.label}).
        </p>
        <div className="form-grid">
          <Field label="Quem vai cortar?"><input className="input" value={f.guestName} onChange={set('guestName')} placeholder="Nome do parente ou amigo" maxLength={60} required autoComplete="off" /></Field>
          <Field label="É o quê do cliente?">
            <select className="input" value={f.relation} onChange={set('relation')} required>
              <option value="">Selecione…</option>
              {RELATIONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          <Field label="Dia">
            <select className="input" value={f.date} onChange={set('date')}>
              {days.map((d) => <option key={d} value={d}>{dateLong(d)}{d === t ? ' (hoje)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Horário"><TimeSelect value={f.time} onChange={(time) => setF({ ...f, time })} required /></Field>
          <Field label="Serviço">
            <select className="input" value={f.serviceId} onChange={set('serviceId')} required={status === 'done'}>
              <option value="">{status === 'done' ? 'Selecione…' : 'Escolher no dia'}</option>
              {services.filter((s) => s.active || s.id === f.serviceId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          {isAdmin && (
            <Field label="Barbeiro">
              <select className="input" value={f.barberId} onChange={set('barberId')}>
                <option value="">—</option>
                {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
          )}
          {canBeDone && (
            <Field label="Situação" full>
              <div className="tabs">
                <button type="button" className={f.status === 'scheduled' ? 'active' : ''} onClick={() => setF({ ...f, status: 'scheduled' })}>Deixar agendado</button>
                <button type="button" className={f.status === 'done' ? 'active' : ''} onClick={() => setF({ ...f, status: 'done' })}>Já foi feito</button>
              </div>
            </Field>
          )}
          <Field label={`Descontar qual corte de ${name.split(' ')[0]}?`} full>
            <select className="input" value={taken.id} onChange={set('takeId')}>
              {balance.available.map((c, i) => (
                <option key={c.id} value={c.id}>{dateLong(c.date)} · {c.time}{i === balance.available.length - 1 ? ' (o último)' : ''}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className={`alert ${left === 0 ? 'red' : 'blue'}`}>
          O corte de {name.split(' ')[0]} em {dm(taken.date)} sai da agenda e vira o corte do convidado.{' '}
          {left === 0
            ? `Este é o último: ${name.split(' ')[0]} fica sem corte até ${balance.billingMode === 'package' ? 'renovar o pacote' : 'o próximo vencimento'}.`
            : `${left === 1 ? 'Fica 1 corte' : `Ficam ${left} cortes`} para ${name.split(' ')[0]}.`}
        </div>
      </form>
    </Modal>
  );
}
