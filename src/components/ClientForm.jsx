import { useState } from 'react';
import { api, dateLong, money, todayISO, WEEKDAYS } from '../api.js';
import { Field, Modal, PasswordInput, TimeSelect, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';
import { useAuth } from '../auth.jsx';

/** Próxima data (a partir de hoje) que cai no dia da semana. */
const nextWeekday = (wd) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  while (d.getDay() !== Number(wd)) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Cadastro / edição de cliente de assinatura (admin e colaborador). */
export default function ClientForm({ client, onClose, onSaved }) {
  const toast = useToast();
  const { plans, services, barbers, closedWeekdays } = useCatalog();
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const sub = client?.subscription;
  const [f, setF] = useState({
    name: client?.name || '',
    email: client?.email || '',
    phone: client?.phone || '',
    password: '',
    planId: sub?.planId || '',
    price: sub?.price ?? '',
    weekday: sub?.weekday ?? 6,
    time: sub?.time || '09:00',
    barberId: sub?.barberId || '',
    defaultServiceId: sub?.defaultServiceId || '',
    startDate: sub?.startDate || nextWeekday(sub?.weekday ?? 6),
    billingMode: sub?.billingMode || 'package',
    cutsPerCycle: sub?.cutsPerCycle || 4,
    dueDay: sub?.dueDay || Math.min(Number((sub?.startDate || todayISO()).slice(8, 10)), 28),
    status: sub?.status || 'active',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  // cadastro novo: enquanto a data do 1º corte não for mexida, ela acompanha o dia fixo escolhido
  const [startTouched, setStartTouched] = useState(!!client);
  const onWeekday = (e) => setF({ ...f, weekday: e.target.value, ...(startTouched ? {} : { startDate: nextWeekday(e.target.value) }) });
  const plan = plans.find((p) => p.id === f.planId);

  const onPlan = (e) => {
    const p = plans.find((x) => x.id === e.target.value);
    setF({ ...f, planId: e.target.value, price: p ? p.price : '' });
  };

  const billing = {
    billingMode: f.billingMode,
    cutsPerCycle: f.billingMode === 'package' ? Number(f.cutsPerCycle) : '',
    dueDay: Number(f.dueDay),
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (client) {
        await api(`/clients/${client.id}`, {
          method: 'PUT',
          body: {
            name: f.name, email: f.email, phone: f.phone, password: f.password || undefined,
            subscription: {
              planId: f.planId, price: f.price, weekday: Number(f.weekday), time: f.time, barberId: f.barberId,
              defaultServiceId: f.defaultServiceId, startDate: f.startDate, status: f.status, ...billing,
            },
          },
        });
      } else {
        await api('/clients', { method: 'POST', body: { ...f, weekday: Number(f.weekday), ...billing } });
      }
      toast(client ? 'Cliente atualizado' : 'Cliente cadastrado ✔');
      onSaved();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const weekdayChanged = sub && Number(f.weekday) !== Number(sub.weekday);
  const startChanged = sub && f.startDate !== sub.startDate;

  return (
    <Modal
      wide
      title={client ? 'Editar cliente' : 'Novo cliente de assinatura'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" form="client-form" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </>
      }
    >
      <form id="client-form" className="stack" onSubmit={submit}>
        <h3 className="gold">Dados do cliente</h3>
        <div className="form-grid">
          <Field label="Nome completo" full><input className="input" value={f.name} onChange={set('name')} required /></Field>
          <Field label="Telefone / WhatsApp"><input className="input" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="(31) 99999-9999" /></Field>
          <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label={client ? 'Nova senha (deixe vazio para manter)' : 'Senha de acesso do cliente'} full>
            <PasswordInput value={f.password} onChange={(password) => setF({ ...f, password })} placeholder={client ? '' : 'Padrão: 1234'} />
          </Field>
        </div>

        <h3 className="gold">Plano e cobrança</h3>
        <div className="form-grid">
          <Field label="Plano">
            <select className="input" value={f.planId} onChange={onPlan} required>
              <option value="">Selecione…</option>
              {plans.filter((p) => p.active || p.id === f.planId).map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.price != null ? ` · ${money(p.price)}` : ''}</option>
              ))}
            </select>
          </Field>
          {isAdmin ? (
            <Field label="Valor (R$)"><input className="input" type="number" step="0.01" min="0" value={f.price} onChange={set('price')} /></Field>
          ) : (
            <Field label="Valor">
              <div className="input" style={{ display: 'flex', alignItems: 'center' }}>{plan?.price != null ? money(plan.price) : '—'}</div>
            </Field>
          )}

          <Field label="Como o cliente paga?" full>
            <div className="tabs">
              <button type="button" className={f.billingMode === 'package' ? 'active' : ''} onClick={() => setF({ ...f, billingMode: 'package' })}>
                Pacote de cortes
              </button>
              <button type="button" className={f.billingMode === 'monthly' ? 'active' : ''} onClick={() => setF({ ...f, billingMode: 'monthly' })}>
                Paga todo dia X
              </button>
            </div>
          </Field>
          {f.billingMode === 'package' ? (
            <Field label="Cortes no pacote">
              <select className="input" value={f.cutsPerCycle} onChange={set('cutsPerCycle')}>
                {[1, 2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n === 1 ? '1 corte (paga por semana)' : `${n} cortes`}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Paga todo dia">
              <select className="input" value={f.dueDay} onChange={set('dueDay')}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Dia {d}</option>)}
              </select>
            </Field>
          )}
          <Field label="Data do 1º corte (início do combo)">
            <input className="input" type="date" value={f.startDate} onChange={(e) => { setStartTouched(true); setF({ ...f, startDate: e.target.value }); }} required />
          </Field>
        </div>
        <div className="alert">
          {f.billingMode === 'package'
            ? `Pacote de ${f.cutsPerCycle} cortes: o cliente paga e tem ${f.cutsPerCycle} cortes, 1 por semana: o 1º corte em ${dateLong(f.startDate)} e os seguintes toda ${WEEKDAYS[f.weekday].toLowerCase()}. Quando acaba o ${f.cutsPerCycle}º corte, renova (vence no próximo corte), sem data fixa no mês. Faltas contam como corte usado.`
            : `Paga todo dia ${f.dueDay} e tem todos os cortes da semana no período (4 ou 5, conforme o mês).`}
        </div>

        <h3 className="gold">Dia e horário</h3>
        <div className="form-grid">
          <Field label="Dia fixo da semana">
            <select className="input" value={f.weekday} onChange={onWeekday}>
              {WEEKDAYS.map((d, i) => {
                const closed = closedWeekdays.includes(i) && Number(sub?.weekday) !== i;
                return <option key={i} value={i} disabled={closed}>{d}{closed ? ' (fechado)' : ''}</option>;
              })}
            </select>
          </Field>
          <Field label="Horário"><TimeSelect value={f.time} onChange={(time) => setF({ ...f, time })} required /></Field>
          {isAdmin && (
            <Field label="Barbeiro preferido">
              <select className="input" value={f.barberId} onChange={set('barberId')}>
                <option value="">—</option>
                {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Serviço padrão (só sugestão para cada corte)">
            <select className="input" value={f.defaultServiceId} onChange={set('defaultServiceId')}>
              <option value="">Escolher em cada corte</option>
              {services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          {client && isAdmin && (
            <Field label="Situação">
              <select className="input" value={f.status} onChange={set('status')}>
                <option value="active">Ativa</option>
                <option value="paused">Pausada</option>
                <option value="canceled">Cancelada</option>
              </select>
            </Field>
          )}
        </div>
        <p className="tiny muted">O serviço padrão não muda o valor do plano: ele só vem pré-escolhido em cada corte (e entra no cálculo da comissão do barbeiro).</p>
        {!isAdmin && <div className="alert blue">O cliente fica na sua agenda. O valor é o do plano escolhido.</div>}
        {startChanged && <div className="alert blue">Novo 1º corte em {dateLong(f.startDate)}: o corte daquela semana passa para essa data, e o pacote conta a partir dele. Se a data já passou, os cortes até hoje entram como realizados.</div>}
        {weekdayChanged && <div className="alert blue">Os próximos cortes ainda não realizados serão movidos para {WEEKDAYS[f.weekday]} na mesma semana.</div>}
        {client && f.status === 'canceled' && sub?.status !== 'canceled' && <div className="alert red">Cancelar remove os cortes futuros. O histórico é mantido.</div>}
      </form>
    </Modal>
  );
}
