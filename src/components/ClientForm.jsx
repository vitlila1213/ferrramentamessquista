import { useState } from 'react';
import { api, money, todayISO, WEEKDAYS } from '../api.js';
import { Field, Modal, PasswordInput, TimeSelect, useToast } from '../ui.jsx';
import { useCatalog } from './useCatalog.js';
import { useAuth } from '../auth.jsx';

/** Cadastro / edição de cliente de assinatura. */
export default function ClientForm({ client, onClose, onSaved }) {
  const toast = useToast();
  const { plans, services, barbers, closedWeekdays } = useCatalog();
  const { user } = useAuth();
  const isAdmin = user.role === 'admin'; // barbeiro cadastra sem valores nem cobrança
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
    startDate: sub?.startDate || todayISO(),
    cutsPerCycle: sub?.cutsPerCycle ?? '',
    dueDay: sub?.dueDay || Math.min(Number((sub?.startDate || todayISO()).slice(8, 10)), 28),
    status: sub?.status || 'active',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const onPlan = (e) => {
    const p = plans.find((x) => x.id === e.target.value);
    setF({ ...f, planId: e.target.value, price: p ? p.price : '' });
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
            subscription: { planId: f.planId, price: f.price, weekday: Number(f.weekday), time: f.time, barberId: f.barberId, defaultServiceId: f.defaultServiceId, startDate: f.startDate, status: f.status, dueDay: Number(f.dueDay), cutsPerCycle: f.cutsPerCycle },
          },
        });
      } else {
        await api('/clients', { method: 'POST', body: { ...f, weekday: Number(f.weekday) } });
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

        <h3 className="gold">Assinatura</h3>
        <div className="form-grid">
          <Field label="Plano">
            <select className="input" value={f.planId} onChange={onPlan} required>
              <option value="">Selecione…</option>
              {plans.filter((p) => p.active || p.id === f.planId).map((p) => <option key={p.id} value={p.id}>{p.name}{isAdmin ? ` · ${money(p.price)}` : ''}</option>)}
            </select>
          </Field>
          {isAdmin && <Field label="Valor mensal (R$)"><input className="input" type="number" step="0.01" min="0" value={f.price} onChange={set('price')} /></Field>}
          <Field label="Dia fixo da semana">
            <select className="input" value={f.weekday} onChange={set('weekday')}>
              {WEEKDAYS.map((d, i) => {
                const closed = closedWeekdays.includes(i) && Number(sub?.weekday) !== i;
                return <option key={i} value={i} disabled={closed}>{d}{closed ? ' (fechado)' : ''}</option>;
              })}
            </select>
          </Field>
          {isAdmin && (<>
          <Field label="Dia do vencimento (todo mês)">
            <select className="input" value={f.dueDay} onChange={set('dueDay')}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Dia {d}</option>)}
            </select>
          </Field>
          <Field label="Cortes por ciclo (de um vencimento ao próximo)">
            <select className="input" value={f.cutsPerCycle} onChange={set('cutsPerCycle')}>
              <option value="">Todos da semana (4 ou 5, conforme o mês)</option>
              {[1, 2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>Pacote de {n} corte{n > 1 ? 's' : ''}</option>)}
            </select>
          </Field>
          </>)}
          <Field label="Horário"><TimeSelect value={f.time} onChange={(time) => setF({ ...f, time })} required /></Field>
          {isAdmin && (
          <Field label="Barbeiro preferido">
            <select className="input" value={f.barberId} onChange={set('barberId')}>
              <option value="">—</option>
              {barbers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          )}
          <Field label="Serviço padrão">
            <select className="input" value={f.defaultServiceId} onChange={set('defaultServiceId')}>
              <option value="">Escolher em cada corte</option>
              {services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          {!client && <Field label="Início da assinatura"><input className="input" type="date" value={f.startDate} onChange={set('startDate')} /></Field>}
          {client && (
            <Field label="Situação">
              <select className="input" value={f.status} onChange={set('status')}>
                <option value="active">Ativa</option>
                <option value="paused">Pausada</option>
                <option value="canceled">Cancelada</option>
              </select>
            </Field>
          )}
        </div>
        {!isAdmin && <div className="alert blue">O cliente fica na sua agenda. Valor, vencimento e pacote de cortes são definidos pelo administrador.</div>}
        {isAdmin && f.cutsPerCycle !== '' && (
          <div className="alert">
            Pacote de {f.cutsPerCycle} corte{Number(f.cutsPerCycle) > 1 ? 's' : ''} por ciclo: cada ciclo começa no dia {f.dueDay} (vencimento) e vai até a véspera do próximo vencimento.
            Os cortes são agendados semana a semana até completar o pacote; semanas além disso ficam livres até a renovação. Faltas contam como corte usado.
          </div>
        )}
        {weekdayChanged && <div className="alert blue">Os próximos cortes ainda não realizados serão movidos para {WEEKDAYS[f.weekday]} na mesma semana.</div>}
        {client && f.status === 'canceled' && sub?.status !== 'canceled' && <div className="alert red">Cancelar remove os cortes futuros. O histórico é mantido.</div>}
      </form>
    </Modal>
  );
}
