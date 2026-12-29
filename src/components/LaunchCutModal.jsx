import { useState } from 'react';
import { api, addDays, dateLong, money, parseISO, todayISO, weekStart, WEEKDAYS } from '../api.js';
import { Field, Modal, TimeSelect, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';

/** O cliente ainda tem corte liberado na agenda (de hoje em diante)? */
export const hasBalance = (client) => {
  const next = client?.nextAppointment;
  return (!!next && !next.guestName) || (client?.cycle?.cuts || []).some((x) => x.status === 'scheduled' && x.date >= todayISO() && !x.guestName);
};
/** Sem corte liberado: 1ª data possível é a segunda-feira depois da semana do último corte (1 corte por semana). */
const firstUnpaidDate = (client) => {
  const last = client?.cycle?.cuts?.at(-1)?.date;
  return last ? addDays(weekStart(last), 7) : client.subscription.startDate;
};
/** Dá para lançar um corte agora? (pacote com corte liberado, ou acabado e com a semana livre) */
export const canLaunchCut = (client) => client?.subscription?.billingMode === 'package' && (hasBalance(client) || firstUnpaidDate(client) <= todayISO());

/**
 * Lança um corte que já foi feito (hoje ou um dia que passou). Usa um corte liberado do cliente ou,
 * se o pacote acabou, conta no próximo e deixa a cobrança pendente. `week`: semana tocada na ficha.
 */
export default function LaunchCutModal({ client, week, onClose, onSaved }) {
  const toast = useToast();
  const { services, barbers, closedWeekdays } = useCatalog();
  const sub = client.subscription;
  const t = todayISO();
  const isPackage = sub.billingMode === 'package';
  const balance = !isPackage || hasBalance(client);
  const min = balance ? sub.startDate : firstUnpaidDate(client);
  const fixed = week ? addDays(week, (Number(sub.weekday) + 6) % 7) : t; // dia fixo dele na semana tocada
  const [f, setF] = useState({ date: fixed > t ? t : fixed < min ? min : fixed, time: sub.time, serviceId: sub.defaultServiceId || '', barberId: sub.barberId || '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const wd = f.date ? parseISO(f.date).getDay() : null;
  const dateError = !f.date ? 'Escolha o dia.'
    : f.date > t ? 'Escolha hoje ou um dia que já passou.'
      : f.date < min ? `Escolha um dia a partir de ${dateLong(min)}.`
        : closedWeekdays.includes(wd) ? `A barbearia fecha ${WEEKDAYS[wd].toLowerCase()}. Escolha outro dia.` : '';
  const newPackage = !balance && client.nextDue?.packageNo > client.cycle?.no;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/clients/${client.id}/launch-cut`, { method: 'POST', body: f });
      toast(r.unpaid ? `Corte lançado ✔ Pacote ${r.packageNo} fica pendente (${money(r.amount)})` : 'Corte lançado ✔');
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Lançar corte já feito"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" form="launch-form" disabled={busy || !!dateError}>{busy ? 'Lançando…' : 'Lançar corte'}</button>
        </>
      }
    >
      <form id="launch-form" className="stack" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Dia do corte"><input className="input" type="date" value={f.date} min={min} max={t} onChange={set('date')} required /></Field>
          <Field label="Horário"><TimeSelect value={f.time} onChange={(time) => setF({ ...f, time })} required /></Field>
          <Field label="Serviço">
            <select className="input" value={f.serviceId} onChange={set('serviceId')} required>
              <option value="">Selecione…</option>
              {services.filter((s) => s.active || s.id === f.serviceId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Barbeiro">
            <select className="input" value={f.barberId} onChange={set('barberId')}>
              <option value="">—</option>
              {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        </div>
        {dateError && <div className="alert red small">{dateError}</div>}
        <div className="alert">
          {balance ? (
            <>
              O corte entra como <b>realizado</b> nesse dia.
              {isPackage && ' Se já houver um corte agendado nessa semana, é ele que muda; se não, sai 1 dos cortes que já estão na agenda (o último). A quantidade do pacote não muda.'}
            </>
          ) : newPackage
            ? <>O corte entra como realizado e já conta como o 1º do pacote {client.nextDue.packageNo}. A cobrança de <b>{money(sub.price)}</b> fica <b>pendente</b>.</>
            : <>O corte entra como realizado e conta no próximo pacote, que está com a cobrança em aberto.</>}
          {!balance && ' Os próximos cortes entram na agenda quando você registrar o pagamento.'}
        </div>
      </form>
    </Modal>
  );
}
