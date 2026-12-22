import { useState } from 'react';
import { api, addDays, dateLong, dm, money, parseISO, todayISO, weekStart } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field, Icon, Modal, StatusBadge, TimeSelect, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';
import GuestCutModal from './GuestCutModal.jsx';

export default function AppointmentModal({ appt, onClose, onSaved }) {
  const { user } = useAuth();
  const toast = useToast();
  const { services, products, barbers, closedWeekdays } = useCatalog();
  const isAdmin = user.role === 'admin';
  const wk = appt.weekKey || weekStart(appt.date);

  const [date, setDate] = useState(appt.date);
  const [time, setTime] = useState(appt.time);
  const [week, setWeek] = useState(wk); // semana escolhida em "Editar dia e horário"
  const [serviceId, setServiceId] = useState(appt.serviceId || '');
  const [barberId, setBarberId] = useState(appt.barberId || '');
  const [notes, setNotes] = useState(appt.notes || '');
  const [items, setItems] = useState((appt.products || []).map((p) => ({ productId: p.productId, qty: p.qty })));
  // serviços adicionais do corte, cobrados à parte (ex.: bigode)
  const [extras, setExtras] = useState((appt.extras || []).map((x) => ({ serviceId: x.serviceId })).filter((x) => x.serviceId));
  const [busy, setBusy] = useState(false);
  const [addingGuest, setAddingGuest] = useState(false);
  const [undoing, setUndoing] = useState(false);

  const activeServices = services.filter((s) => s.active || s.id === appt.serviceId);
  const activeProducts = products.filter((p) => p.active);
  const productsTotal = items.reduce((s, it) => s + (products.find((p) => p.id === it.productId)?.price || 0) * it.qty, 0);
  const t = todayISO();
  // semanas e dias para remarcar: a do corte e, se o cliente avisou que não vem, as próximas
  const thisWeek = weekStart(t);
  const daysOf = (w) => Array.from({ length: 7 }, (_, i) => addDays(w, i))
    .filter((d) => d === appt.date || (!closedWeekdays.includes(parseISO(d).getDay()) && (w === wk || d >= t)));
  const firstWeek = wk < thisWeek ? wk : thisWeek;
  const lastWeek = addDays(wk > thisWeek ? wk : thisWeek, 56);
  const weeks = [];
  if (appt.guestName) weeks.push(wk);
  else for (let w = firstWeek; w <= lastWeek; w = addDays(w, 7)) if (w === wk || (w >= thisWeek && daysOf(w).length)) weeks.push(w);
  const weekName = (w) => `${w === thisWeek ? 'Esta semana' : w === addDays(thisWeek, 7) ? 'Próxima semana' : 'Semana'} · ${dm(w)} a ${dm(addDays(w, 6))}`;
  const chooseWeek = (w) => {
    const days = daysOf(w);
    const same = addDays(w, (parseISO(appt.date).getDay() + 6) % 7);
    setWeek(w);
    setDate(w === wk ? appt.date : days.includes(same) ? same : days[0]);
  };
  const nextWeek = weeks.find((w) => w > wk);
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
      await fn();
      toast(msg);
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
      await api(`/appointments/${saved.id}/status`, { method: 'POST', body: { status, serviceId, products: items, extras } });
    }, status === 'done' ? 'Corte registrado ✔' : status === 'missed' ? 'Falta registrada' : 'Corte reaberto');

  const addItem = () => activeProducts[0] && setItems([...items, { productId: activeProducts[0].id, qty: 1 }]);
  const setQty = (i, v) => setItems(items.map((x, j) => (j === i ? { ...x, qty: Math.min(99, Math.max(1, Math.floor(Number(v)) || 1)) } : x)));

  const isDone = appt.status === 'done' || appt.status === 'missed';

  const undoGuest = () => run(() => api(`/appointments/${appt.id}/guest`, { method: 'DELETE' }), `Corte devolvido para ${appt.clientName.trim()} ✔`);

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
            <button className="btn danger" disabled={busy || date > t} onClick={() => setStatus('missed')}>Faltou</button>
          )}
          <button className="btn" disabled={busy} onClick={save}>Salvar</button>
          {appt.status !== 'done' && (
            <button className="btn primary" disabled={busy || date > t} onClick={() => setStatus('done')} title={date > t ? 'Só é possível concluir no dia do corte' : ''}>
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
        <StatusBadge appt={appt} />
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
          {nextWeek && week === wk && (
            <button type="button" className="btn sm" style={{ marginBottom: 12 }} onClick={() => chooseWeek(nextWeek)}>
              Avisou que não vem: passar para a semana seguinte
            </button>
          )}
          <div className="form-grid">
            {weeks.length > 1 && (
              <Field label="Semana" full>
                <select className="input" value={week} onChange={(e) => chooseWeek(e.target.value)}>
                  {weeks.map((w) => <option key={w} value={w}>{weekName(w)}</option>)}
                </select>
              </Field>
            )}
            <Field label="Novo dia">
              <select className="input" value={date} onChange={(e) => setDate(e.target.value)}>
                {daysOf(week).map((d) => <option key={d} value={d}>{dateLong(d)}</option>)}
              </select>
            </Field>
            <Field label="Horário">
              <TimeSelect value={time} onChange={setTime} />
            </Field>
          </div>
          {week > wk && (
            <div className="alert blue small" style={{ marginTop: 10 }}>
              O cliente volta em <b>{dateLong(date)}</b> e não leva falta. Toque em <b>Salvar</b> para confirmar.
              <br /><b>Pacote:</b> ele não perde o corte; se precisar, os próximos andam para as semanas seguintes.
              <br /><b>Paga por mês:</b> fica sem corte até lá e continua normal a partir dessa data.
            </div>
          )}
          {week < wk && (
            <div className="alert blue small" style={{ marginTop: 10 }}>
              O cliente volta a ter corte em <b>{dateLong(date)}</b>. Só funciona se ele não tiver outro corte nessa semana.
            </div>
          )}
          {week === wk && <p className="tiny muted" style={{ marginTop: 8 }}>Muda só este corte, dentro da semana de {dm(wk)} a {dm(addDays(wk, 6))}{appt.guestName ? ". É o corte do convidado; o do cliente não muda." : " (1 corte por semana). Para mudar o dia de toda semana, edite o cliente em Clientes."}</p>}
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
