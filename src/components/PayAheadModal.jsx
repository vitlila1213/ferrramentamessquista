import { useState } from 'react';
import { api, dm, money, todayISO } from '../api.js';
import { Icon, Modal, useToast } from '../ui.jsx';
import { PaidFields, paidOnError } from './PaymentModal.jsx';

/**
 * Registrar pagamento de quem paga por pacote ou por semana (pacote de 1 corte).
 * O cliente pode pagar mais de um de uma vez: os próximos cortes já entram na agenda como pagos.
 * `due`: próximo vencimento do cliente (clientId, name, amount, size, packageNo).
 */
export default function PayAheadModal({ due, onClose, onSaved }) {
  const toast = useToast();
  const [count, setCount] = useState(1);
  const [method, setMethod] = useState('pix');
  const [paidOn, setPaidOn] = useState(todayISO); // dia em que o cliente pagou
  const [busy, setBusy] = useState(false);
  const size = Number(due.size) || 1;
  const weekly = size === 1;
  const unit = (n) => (weekly ? (n === 1 ? 'semana' : 'semanas') : n === 1 ? 'pacote' : 'pacotes');
  const total = Math.round(count * Number(due.amount) * 100) / 100;
  const cuts = count * size;

  const save = async () => {
    setBusy(true);
    try {
      const r = await api('/payments/advance', { method: 'POST', body: { clientId: due.clientId, count, method, paidOn } });
      const until = r.until ? `, cortes pagos até ${dm(r.until)}` : '';
      toast(`${r.paid} ${unit(r.paid)} de ${due.name.trim()} pago${r.paid === 1 ? '' : 's'} (${money(r.total)})${until} ✔`);
      onSaved();
      onClose();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Pagamento · ${due.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn success" disabled={busy || !!paidOnError(paidOn)} onClick={save}><Icon name="check" />Confirmar {money(total)}</button>
        </>
      }
    >
      <div className="small muted">
        {weekly ? 'Paga por semana' : `Pacote de ${size} cortes`} · {money(due.amount)} {weekly ? 'a semana' : 'o pacote'}
        {due.overdue ? ` · em aberto desde ${dm(due.dueDate)}` : due.dueDate ? ` · próximo vencimento ${dm(due.dueDate)}` : ''}
      </div>

      <div className="col">
        <label className="small muted">Quantas {weekly ? 'semanas' : 'pacotes'} o cliente está pagando?</label>
        <div className="row wrap" style={{ gap: 8 }}>
          {[1, 2, 3, 4].map((n) => (
            <button key={n} type="button" className={`btn ${count === n ? 'primary' : ''}`} onClick={() => setCount(n)}>
              {n} {unit(n)}
            </button>
          ))}
          <div className="qty">
            <button type="button" className="btn icon" onClick={() => setCount(Math.max(1, count - 1))} aria-label="Menos">−</button>
            <span className="qty-value">{count}</span>
            <button type="button" className="btn icon" onClick={() => setCount(Math.min(12, count + 1))} aria-label="Mais">+</button>
          </div>
        </div>
      </div>

      <PaidFields paidOn={paidOn} setPaidOn={setPaidOn} method={method} setMethod={setMethod} />

      <p className="small muted">Ele já cortou? Confirme o pagamento e depois, na ficha do cliente, toque em <b>Lançar corte já feito</b> e escolha o dia.</p>
      <div className="alert">
        Total: <b>{money(total)}</b> por {count} {unit(count)} · {cuts} corte{cuts === 1 ? '' : 's'}.
        {count > 1 && ` O cliente fica com ${count - 1} ${unit(count - 1)} pag${weekly ? 'a' : 'o'}${count - 1 === 1 ? '' : 's'} adiantad${weekly ? 'a' : 'o'}${count - 1 === 1 ? '' : 's'}: os próximos cortes já entram na agenda e a próxima cobrança só vem depois deles.`}
      </div>
    </Modal>
  );
}
