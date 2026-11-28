import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { currentPushSubscription, disablePush, enablePush, pushSupported } from '../push.js';
import { Icon, useToast } from '../ui.jsx';

/** Ativar / desativar notificações push neste aparelho. */
export default function PushCard({ compact }) {
  const toast = useToast();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    currentPushSubscription().then((s) => setOn(!!s)).catch(() => {});
  }, []);

  const enable = async () => {
    setBusy(true);
    try {
      await enablePush();
      setOn(true);
      const r = await api('/push/test', { method: 'POST' });
      toast(r.sent ? 'Notificações ativadas ✔' : 'Inscrição salva, mas o envio de teste falhou.');
    } catch (e) {
      toast(e.message, 'error');
    } finally { setBusy(false); }
  };
  const disable = async () => {
    setBusy(true);
    try { await disablePush(); setOn(false); toast('Notificações desativadas'); } finally { setBusy(false); }
  };
  const test = async () => {
    const r = await api('/push/test', { method: 'POST' }).catch((e) => ({ error: e.message }));
    toast(r.sent ? 'Notificação de teste enviada' : r.error || 'Nenhum aparelho inscrito', r.sent ? 'ok' : 'error');
  };

  return (
    <div className="card">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <span className="gold" style={{ marginTop: 2 }}><Icon name="bell" /></span>
        <div className="grow">
          <h3>Lembretes de corte</h3>
          {!compact && (
            <p className="small muted" style={{ marginTop: 4 }}>
              Receba um aviso <b>1 dia antes</b> e outro <b>no dia</b> do seu corte.
              {!pushSupported() && ' No iPhone, adicione o app à Tela de Início pelo Safari para receber notificações.'}
            </p>
          )}
          <div className="row wrap" style={{ marginTop: 10 }}>
            {on ? (
              <>
                <span className="badge green">Ativado neste aparelho</span>
                <button className="btn sm" onClick={test}>Testar</button>
                <button className="btn sm ghost" onClick={disable} disabled={busy}>Desativar</button>
              </>
            ) : (
              <button className="btn primary sm" onClick={enable} disabled={busy}>{busy ? 'Ativando…' : 'Ativar notificações'}</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
