import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth, ROLE_LABEL } from '../auth.jsx';
import { Avatar, Field, useToast } from '../ui.jsx';
import { invalidateCatalog } from '../components/useCatalog.js';
import PushCard from '../components/PushCard.jsx';

function InstallCard() {
  const [prompt, setPrompt] = useState(null);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  useEffect(() => {
    const h = (e) => { e.preventDefault(); setPrompt(e); };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  if (standalone) return null;
  return (
    <div className="card">
      <h3>Instalar o aplicativo</h3>
      <p className="small muted" style={{ marginTop: 4 }}>
        {prompt ? 'Instale o app na tela inicial para abrir mais rápido e receber notificações.' : 'Android/Chrome: menu ⋮ › Instalar app. iPhone: Safari › Compartilhar › Adicionar à Tela de Início.'}
      </p>
      {prompt && <button className="btn primary sm" style={{ marginTop: 10 }} onClick={() => { prompt.prompt(); setPrompt(null); }}>Instalar</button>}
    </div>
  );
}

export default function Settings() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === 'admin';
  const [s, setS] = useState(null);
  const [pw, setPw] = useState({ current: '', password: '' });

  useEffect(() => { if (isAdmin) api('/settings').then(setS); }, [isAdmin]);

  const saveSettings = async (e) => {
    e.preventDefault();
    try { setS(await api('/settings', { method: 'PUT', body: s })); invalidateCatalog(); toast('Configurações salvas ✔'); } catch (err) { toast(err.message, 'error'); }
  };
  const runNow = async () => {
    try { await api('/push/run', { method: 'POST' }); toast('Verificação de lembretes executada'); } catch (err) { toast(err.message, 'error'); }
  };
  const changePw = async (e) => {
    e.preventDefault();
    try { await api('/auth/password', { method: 'PUT', body: pw }); setPw({ current: '', password: '' }); toast('Senha alterada ✔'); } catch (err) { toast(err.message, 'error'); }
  };

  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <div className="page-head"><h1>{isAdmin ? 'Configurações' : 'Minha conta'}</h1></div>

      <div className="card row">
        <Avatar name={user.name} lg />
        <div className="grow">
          <h2>{user.name}</h2>
          <div className="small muted">{user.email || user.phone} · {ROLE_LABEL[user.role]}</div>
        </div>
      </div>

      <PushCard />
      <InstallCard />

      {isAdmin && s && (
        <form className="card stack" onSubmit={saveSettings}>
          <h3>Barbearia e lembretes</h3>
          <div className="form-grid">
            <Field label="Nome da barbearia" full><input className="input" value={s.shopName} onChange={(e) => setS({ ...s, shopName: e.target.value })} /></Field>
            <Field label="Aviso 1 dia antes — a partir de (hora)">
              <input className="input" type="number" min="0" max="23" value={s.reminderEveHour} onChange={(e) => setS({ ...s, reminderEveHour: e.target.value })} />
            </Field>
            <Field label="Aviso no dia do corte — a partir de (hora)">
              <input className="input" type="number" min="0" max="23" value={s.reminderDayHour} onChange={(e) => setS({ ...s, reminderDayHour: e.target.value })} />
            </Field>
          </div>
          <div className="field">
            <label>Dias em que a barbearia fecha (não aparecem para agendar)</label>
            <div className="tabs" style={{ flexWrap: 'wrap' }}>
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d, i) => {
                const closed = (s.closedWeekdays || []).includes(i);
                return (
                  <button
                    type="button"
                    key={d}
                    className={closed ? 'active' : ''}
                    style={closed ? { color: 'var(--red)' } : undefined}
                    onClick={() => setS({ ...s, closedWeekdays: closed ? s.closedWeekdays.filter((x) => x !== i) : [...(s.closedWeekdays || []), i] })}
                  >
                    {d}{closed ? ' · fechado' : ''}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="tiny muted">Os lembretes de corte e de renovação (3 dias antes e no dia do vencimento) vão por push para os clientes com notificações ativas. O aviso do dia do corte só é enviado antes do horário.</p>
          <div className="row wrap">
            <button className="btn primary">Salvar</button>
            <button type="button" className="btn" onClick={runNow}>Rodar verificação agora</button>
          </div>
        </form>
      )}

      <form className="card stack" onSubmit={changePw}>
        <h3>Alterar senha</h3>
        <div className="form-grid">
          <Field label="Senha atual"><input className="input" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required /></Field>
          <Field label="Nova senha"><input className="input" type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} required /></Field>
        </div>
        <div><button className="btn">Alterar senha</button></div>
      </form>
    </div>
  );
}
