import { useState } from 'react';
import { api, addDays, dateLong, money, parseISO, todayISO, weekStart, WEEKDAYS } from '../api.js';
import { Field, Modal, TimeSelect, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';

/** 1ª data em que dá para lançar: a segunda-feira depois da semana do último corte (1 corte por semana). */
export const firstUnpaidDate = (lastDate) => addDays(weekStart(lastDate), 7);

/**
 * O pacote acabou, o cliente cortou e vai pagar depois: lança o corte como realizado.
 * Conta como corte do próximo pacote, que fica com a cobrança pendente.
 */
export default function UnpaidCutModal({ client, lastDate, onClose, onSaved }) {
  const toast = useToast();
  const { services, barbers, closedWeekdays } = useCatalog();
  const sub = client.subscription;
  const t = todayISO();
  const min = firstUnpaidDate(lastDate);
  const [f, setF] = useState({ date: t, time: sub.time, serviceId: sub.defaultServiceId || '', barberId: sub.barberId || '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const wd = f.date ? parseISO(f.date).getDay() : null;
  const dateError = !f.date ? 'Escolha o dia.'
    : f.date > t ? 'Escolha hoje ou um dia que já passou.'
      : f.date < min ? `Escolha um dia a partir de ${dateLong(min)}.`
        : closedWeekdays.includes(wd) ? `A barbearia fecha ${WEEKDAYS[wd].toLowerCase()}. Escolha outro dia.` : '';
  const newPackage = client.nextDue.packageNo > client.cycle.no;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api(`/clients/${client.id}/unpaid-cut`, { method: 'POST', body: f });
      toast(`Corte lançado ✔ Pacote ${r.packageNo} fica pendente (${money(r.amount)})`);
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Lançar corte (paga depois)"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" form="unpaid-form" disabled={busy || !!dateError}>{busy ? 'Lançando…' : 'Lançar corte'}</button>
        </>
      }
    >
      <form id="unpaid-form" className="stack" onSubmit={submit}>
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
          {newPackage
            ? <>O corte entra como realizado e já conta como o 1º do pacote {client.nextDue.packageNo}. A cobrança de <b>{money(sub.price)}</b> fica <b>pendente</b>.</>
            : <>O corte entra como realizado e conta no pacote {client.nextDue.packageNo}, que continua com <b>{money(client.nextDue.amount)}</b> em aberto.</>}
          {' '}Os próximos cortes entram na agenda quando você registrar o pagamento.
        </div>
      </form>
    </Modal>
  );
}
