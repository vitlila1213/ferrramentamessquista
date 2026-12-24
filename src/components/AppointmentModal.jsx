import { useState } from 'react';
import { api, addDays, dateLong, dm, money, parseISO, todayISO, weekStart, WEEKDAYS } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field, Icon, Modal, StatusBadge, TimeSelect, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';
import GuestCutModal from './GuestCutModal.jsx';
import ClientForm from './ClientForm.jsx';

export default function AppointmentModal({ appt, onClose, onSaved }) {
  const { user } = useAuth();
  const toast = useToast();
  const { services, products, barbers, closedWeekdays } = useCatalog();
  const isAdmin = user.role === 'admin';
  const wk = appt.weekKey || weekStart(appt.date);

  const [date, setDate] = useState(appt.date);
  const [time, setTime] = useState(appt.time);
  const [serviceId, setServiceId] = useState(appt.serviceId || '');
  const [barberId, setBarberId] = useState(appt.barberId || '');
  const [notes, setNotes] = useState(appt.notes || '');
  const [items, setItems] = useState((appt.products || []).map((p) => ({ productId: p.productId, qty: p.qty })));
  // serviços adicionais do corte, cobrados à parte (ex.: bigode)
  const [extras, setExtras] = useState((appt.extras || []).map((x) => ({ serviceId: x.serviceId })).filter((x) => x.serviceId));
  const [busy, setBusy] = useState(false);
  const [addingGuest, setAddingGuest] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [client, setClient] = useState(null); // cadastro aberto para edição

  const activeServices = services.filter((s) => s.active || s.id === appt.serviceId);
  const activeProducts = products.filter((p) => p.active);
  const productsTotal = items.reduce((s, it) => s + (products.find((p) => p.id === it.productId)?.price || 0) * it.qty, 0);
  const t = todayISO();
  // novo dia: qualquer data até 8 semanas à frente (convidado: só na mesma semana)
  const thisWeek = weekStart(t);
  const week = date ? weekStart(date) : wk;
  const minDate = appt.guestName || wk < t ? wk : t;
  const maxDate = addDays(appt.guestName ? wk : addDays(wk > thisWeek ? wk : thisWeek, 56), 6);
  const dateError = !date ? 'Escolha o dia.'
    : date === appt.date ? ''
      : closedWeekdays.includes(parseISO(date).getDay()) ? `A barbearia fecha ${WEEKDAYS[parseISO(date).getDay()].toLowerCase()}. Escolha outro dia.`
        : date < minDate || (week !== wk && date < t) ? 'Escolha um dia de hoje em diante.'
          : date > maxDate ? (appt.guestName ? 'O corte do convidado só muda dentro da mesma semana.' : `Escolha um dia até ${dm(maxDate)}.`)
            : '';
  // valor do serviço conforme quem faz: ADM ou colaborador
  const barberRole = barbers.find((b) => b.id === barberId)?.role;
  const servicePrice = (s) => (barberRole === 'collaborator' && s.priceCollaborator != null ? s.priceCollaborator : s.price);

  const saveBase = async () => {
    const body = { serviceId, notes };
    if (isAdmin) body.barberId = barberId;
    if (isAdmin) Object.assign(body, { date, time });
    return api(`/appointments/${appt.id}`, { method: 'PUT', body });
  };

  const run = async (fn, msg) => {
    setBusy(true);
    try {
      const r = await fn();
      toast(r?.removed ? 'Lançamento desfeito: o corte sem pagamento foi retirado' : msg);
      onSaved();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = () => run(saveBase, date !== appt.date || time !== appt.time ? 'Corte realocado ✔' : 'Alterações salvas');
  const setStatus = (status) =>
    run(async () => {
      const saved = await saveBase();
      return api(`/appointments/${saved.id}/status`, { method: 'POST', body: { status, serviceId, products: items, extras } });
    }, status === 'done' ? 'Corte registrado ✔' : status === 'missed' ? 'Falta registrada' : 'Corte reaberto');

  const addItem = () => activeProducts[0] && setItems([...items, { productId: activeProducts[0].id, qty: 1 }]);
  const setQty = (i, v) => setItems(items.map((x, j) => (j === i ? { ...x, qty: Math.min(99, Math.max(1, Math.floor(Number(v)) || 1)) } : x)));

  const isDone = appt.status === 'done' || appt.status === 'missed';

  const undoGuest = () => run(() => api(`/appointments/${appt.id}/guest`, { method: 'DELETE' }), `Corte devolvido para ${appt.clientName.trim()} ✔`);

  const openClient = async () => {
    setBusy(true);
    try { setClient(await api(`/clients/${appt.clientId}`)); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  if (client) return <ClientForm client={client} onClose={() => setClient(null)} onSaved={onSaved} />;

  if (addingGuest) {
    return <GuestCutModal client={{ id: appt.clientId, name: appt.clientName }} date={appt.date} onClose={() => setAddingGuest(false)} onSaved={onSaved} />;
  }

  return (
    <Modal
      title={appt.guestName || appt.clientName}
      onClose={onClose}
      footer={
        <>
          {isDone ? (
            <button className="btn" disabled={busy} onClick={() => setStatus('scheduled')}>Reabrir</button>
          ) : (
            <button className="btn danger" disabled={busy || !!dateError || date > t} onClick={() => setStatus('missed')}>Faltou</button>
          )}
          <button className="btn" disabled={busy || !!dateError} onClick={save}>Salvar</button>
          {appt.status !== 'done' && (
            <button className="btn primary" disabled={busy || !!dateError || date > t} onClick={() => setStatus('done')} title={date > t ? 'Só é possível concluir no dia do corte' : ''}>
              <Icon name="check" />Realizado
            </button>
          )}
          {appt.status === 'done' && (
            <button className="btn primary" disabled={busy} onClick={() => setStatus('done')}><Icon name="check" />Atualizar</button>
          )}
        </>
      }
    >
      <div className="row between wrap">
        <div>
          <div style={{ fontWeight: 600 }}>{dateLong(appt.date)} · {appt.time}</div>
          <div className="tiny muted">Semana de {dm(wk)} a {dm(addDays(wk, 6))}{appt.clientPhone ? ` · ${appt.clientPhone}` : ''}</div>
        </div>
        <div className="row">
          <StatusBadge appt={appt} />
          {isAdmin && <button className="btn sm" disabled={busy} onClick={openClient}><Icon name="edit" />Editar cadastro</button>}
        </div>
      </div>

      {appt.guestName ? (
        <div className="alert">
          <b>Convidado{appt.guestRelation ? ` (${appt.guestRelation})` : ''} de {appt.clientName.trim()}.</b> Este corte já foi descontado do total do cliente.
          {appt.status === 'scheduled' && (
            <div className="row wrap" style={{ marginTop: 10, gap: 8 }}>
              {undoing ? (
                <>
                  <span className="small">Desistir e devolver o corte ao cliente?</span>
                  <button className="btn sm danger" disabled={busy} onClick={undoGuest}>Sim, devolver</button>
                  <button className="btn sm" disabled={busy} onClick={() => setUndoing(false)}>Não</button>
                </>
              ) : <button className="btn sm" onClick={() => setUndoing(true)}>O convidado não vem mais</button>}
            </div>
          )}
        </div>
      ) : (
        <div className="row between wrap">
          <span className="small muted">Trouxe um parente ou amigo?</span>
          <button className="btn sm" onClick={() => setAddingGuest(true)}><Icon name="plus" />Usar mais 1 corte</button>
        </div>
      )}

      {isAdmin && !isDone && (
        <div className="card" style={{ background: 'var(--surface-2)' }}>
          <h3 style={{ marginBottom: 10 }}>Editar dia e horário</h3>
          <div className="form-grid">
            <Field label="Dia deste corte">
              <input className="input" type="date" value={date} min={minDate} max={maxDate} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Horário">
              <TimeSelect value={time} onChange={setTime} />
            </Field>
          </div>
          {dateError && <div className="alert red small" style={{ marginTop: 10 }}>{dateError}</div>}
          {!dateError && week > wk && (
            <div className="alert blue small" style={{ marginTop: 10 }}>
              O cliente volta em <b>{dateLong(date)}</b> e não leva falta. Toque em <b>Salvar</b> para confirmar.
              <br /><b>Pacote:</b> ele não perde o corte; se precisar, os próximos andam para as semanas seguintes.
              <br /><b>Paga por mês:</b> fica sem corte até lá e continua normal a partir dessa data.
            </div>
          )}
          {!dateError && week < wk && (
            <div className="alert blue small" style={{ marginTop: 10 }}>
              O cliente volta a ter corte em <b>{dateLong(date)}</b>. Só funciona se ele não tiver outro corte nessa semana.
            </div>
          )}
          <p className="tiny muted" style={{ marginTop: 8 }}>
            {date && date !== appt.date && !dateError && <><b>{dateLong(date)}</b> · </>}
            {appt.guestName ? 'Muda só o corte do convidado, dentro da mesma semana.' : 'Muda só este corte. Para mudar o dia de toda semana, use “Editar cadastro”.'}
          </p>
        </div>
      )}

      <div className="form-grid">
        <Field label="Serviço">
          <select className="input" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">Selecione…</option>
            {activeServices.map((s) => <option key={s.id} value={s.id}>{s.name}{isAdmin ? ` · ${money(servicePrice(s))}` : ''}</option>)}
          </select>
        </Field>
        {isAdmin && (
          <Field label="Barbeiro">
            <select className="input" value={barberId} onChange={(e) => setBarberId(e.target.value)}>
              <option value="">—</option>
              {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        )}
      </div>

      <div className="col">
        <div className="row between">
          <label className="small muted">Serviços adicionais (cobrados à parte)</label>
          <button className="btn sm" onClick={() => activeServices[0] && setExtras([...extras, { serviceId: activeServices[0].id }])} disabled={!activeServices.length}><Icon name="plus" />Adicional</button>
        </div>
        {extras.map((x, i) => (
          <div key={i} className="row">
            <select className="input grow" value={x.serviceId} onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { serviceId: e.target.value } : y)))}>
              {activeServices.map((sv) => <option key={sv.id} value={sv.id}>{sv.name}{isAdmin ? ` · ${money(sv.price)}` : ''}</option>)}
            </select>
            <button className="btn ghost icon" onClick={() => setExtras(extras.filter((_, j) => j !== i))} aria-label="Remover"><Icon name="x" /></button>
          </div>
        ))}
        {isAdmin && extras.length > 0 && <div className="small right">Total adicionais: <b>{money(extras.reduce((acc, x) => acc + Number(services.find((sv) => sv.id === x.serviceId)?.price || 0), 0))}</b></div>}
      </div>

      <div className="col">
        <div className="row between">
          <label className="small muted">Produtos vendidos (opcional) · use − e + para a quantidade</label>
          <button className="btn sm" onClick={addItem} disabled={!activeProducts.length}><Icon name="plus" />Produto</button>
        </div>
        {items.map((it, i) => (
          <div key={i} className="row">
            <select className="input grow" value={it.productId} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
              {products.filter((p) => p.active || p.id === it.productId).map((p) => <option key={p.id} value={p.id}>{p.name}{isAdmin ? ` · ${money(p.price)}` : ''}</option>)}
            </select>
            <div className="qty" title="Quantidade">
              <button type="button" className="btn icon" onClick={() => setQty(i, it.qty - 1)} disabled={it.qty <= 1} aria-label="Diminuir quantidade">−</button>
              <input className="qty-value" type="number" inputMode="numeric" min="1" value={it.qty} onChange={(e) => setQty(i, e.target.value)} aria-label="Quantidade" />
              <button type="button" className="btn icon" onClick={() => setQty(i, it.qty + 1)} aria-label="Aumentar quantidade">+</button>
            </div>
            <button className="btn ghost icon" onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label="Remover"><Icon name="x" /></button>
          </div>
        ))}
        {items.length > 0 && (
          <div className="small right">
            {items.reduce((s, it) => s + it.qty, 0)} ite{items.reduce((s, it) => s + it.qty, 0) === 1 ? 'm' : 'ns'}
            {isAdmin && <> · Total produtos: <b>{money(productsTotal)}</b></>}
          </div>
        )}}
      </div>

      <Field label="Observações">
        <textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: preferiu máquina 2 nas laterais" />
      </Field>
    </Modal>
  );
}
