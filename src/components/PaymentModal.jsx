import { useState } from 'react';
import { api, money, toISO, todayISO } from '../api.js';
import { Field, Icon, Modal, useToast } from '../ui.jsx';

const METHODS = [['pix', 'Pix'], ['dinheiro', 'Dinheiro'], ['cartao', 'Cartão']];

/** Aviso quando o dia do pagamento não serve ('' = pode). */
export const paidOnError = (v) => (!v ? 'Escolha o dia do pagamento.' : v > todayISO() ? 'O dia do pagamento não pode ser depois de hoje.' : '');

/** Dia em que o cliente pagou e a forma de pagamento. */
export function PaidFields({ paidOn, setPaidOn, method, setMethod }) {
  const error = paidOnError(paidOn);
  return (
    <>
      <Field label="Dia em que o cliente pagou">
        <input className="input" type="date" value={paidOn} max={todayISO()} onChange={(e) => setPaidOn(e.target.value)} />
      </Field>
      {error && <div className="alert red small">{error}</div>}
      <div className="col">
        <label className="small muted">Forma de pagamento</label>
        <div className="tabs">
          {METHODS.map(([k, l]) => (
            <button key={k} type="button" className={method === k ? 'active' : ''} onClick={() => setMethod(k)}>{l}</button>
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * Registra o pagamento de uma cobrança ou corrige a data de um que já foi registrado (`paidAt`).
 * `payment`: { paymentId, name, label, amount, paidAt, method }; sem paymentId (mês ainda sem cobrança), { clientId, month, packageNo, dueDate }.
 */
export default function PaymentModal({ payment, onClose, onSaved }) {
  const toast = useToast();
  const editing = !!payment.paidAt;
  const [paidOn, setPaidOn] = useState(editing ? toISO(new Date(payment.paidAt)) : todayISO());
  const [method, setMethod] = useState(payment.method || 'pix');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const { paymentId, clientId, month, packageNo, dueDate } = payment;
      if (paymentId) await api(`/payments/${paymentId}`, { method: 'POST', body: { ...(editing ? {} : { status: 'paid' }), method, paidOn } });
      else await api('/payments/renew', { method: 'POST', body: { clientId, month, packageNo, dueDate, method, paidOn } });
      toast(editing ? 'Pagamento corrigido ✔' : `Pagamento de ${payment.name.trim()} registrado ✔`);
      onSaved();
      onClose();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`${editing ? 'Corrigir pagamento' : 'Pagamento'} · ${payment.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn success" disabled={busy || !!paidOnError(paidOn)} onClick={save}><Icon name="check" />{editing ? 'Salvar' : 'Confirmar pagamento'}</button>
        </>
      }
    >
      {(payment.label || payment.amount != null) && (
        <div className="small muted">{[payment.label, payment.amount != null && money(payment.amount)].filter(Boolean).join(' · ')}</div>
      )}
      <PaidFields paidOn={paidOn} setPaidOn={setPaidOn} method={method} setMethod={setMethod} />
    </Modal>
  );
}
