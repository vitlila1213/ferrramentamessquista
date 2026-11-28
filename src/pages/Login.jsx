import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { Field } from '../ui.jsx';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="card stack" onSubmit={submit}>
        <div style={{ textAlign: 'center' }}>
          <img className="login-logo" src="/icons/icon-192.png" alt="" />
          <h1>Barbearia Mesquita</h1>
          <p className="muted small" style={{ marginTop: 4 }}>Clube de assinatura · 1 corte por semana</p>
        </div>
        {error && <div className="alert red">{error}</div>}
        <Field label="E-mail ou telefone">
          <input className="input" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="Senha">
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <button className="btn primary block" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        <p className="tiny faint" style={{ textAlign: 'center' }}>Acesso de administrador, colaborador ou cliente.</p>
      </form>
    </div>
  );
}
