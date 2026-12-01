import { useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../auth.jsx';

// Formato do cartão: polígono de 8 pontos (o navegador interpola um formato no outro).
// a = canto de cima/esquerda, b = cima/direita, c = baixo/direita, d = baixo/esquerda
const shape = (a, b, c, d) =>
  `polygon(${a}px 0, calc(100% - ${b}px) 0, 100% ${b}px, 100% calc(100% - ${c}px), calc(100% - ${c}px) 100%, ${d}px 100%, 0 calc(100% - ${d}px), 0 ${a}px)`;
const CARD = shape(44, 0, 44, 0);
const EASE = 'cubic-bezier(.22,1,.36,1)';

const ICON = {
  user: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4.5 20c1.3-3.6 4-5.4 7.5-5.4s6.2 1.8 7.5 5.4" /></svg>,
  lock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>,
};

export default function Login() {
  const { login, checkCredentials, finishLogin } = useAuth();
  const [mode, setMode] = useState('login'); // login | help
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const stageRef = useRef(null);
  const cardRef = useRef(null);
  const contentRef = useRef(null);
  const ringRef = useRef(null);
  const c1Ref = useRef(null);
  const c2Ref = useRef(null);
  const switching = useRef(false);
  const pending = useRef(null); // { side, oct, f1, f2 } entre o octógono e o formulário novo

  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // campos entram um a um
  const enterFields = () => {
    if (reduced || !contentRef.current) return;
    [...contentRef.current.children].forEach((el, i) =>
      el.animate(
        [{ opacity: 0, transform: 'translateY(8px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'none' }],
        { duration: 420, delay: i * 45, easing: EASE, fill: 'backwards' }
      )
    );
  };

  // primeira entrada
  useLayoutEffect(() => { enterFields(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // depois que o React atualizou o conteúdo (outro formulário ou mensagem de erro):
  // o octógono volta a ser cartão
  const [flip, setFlip] = useState(0);
  useLayoutEffect(() => {
    const p = pending.current;
    const card = cardRef.current;
    if (!p || !card) return;
    pending.current = null;
    card.style.height = '';
    const after = card.offsetHeight;
    card.style.height = `${p.side}px`;
    p.turn.cancel();
    const back = card.animate(
      [{ clipPath: shape(p.oct, p.oct, p.oct, p.oct), height: `${p.side}px` }, { clipPath: CARD, height: `${after}px` }],
      { duration: 560, easing: EASE }
    );
    p.f1.reverse();
    p.f2.reverse();
    contentRef.current.getAnimations().forEach((a) => a.cancel());
    contentRef.current.style.opacity = '';
    enterFields();
    back.finished.finally(() => { card.style.height = ''; switching.current = false; });
  }, [flip]); // eslint-disable-line react-hooks/exhaustive-deps

  const ringPulse = (opts = {}) =>
    ringRef.current.animate(
      [{ opacity: 0.9, transform: 'scale(.5)' }, { opacity: 0, transform: 'scale(2.6)' }],
      { duration: 700, easing: 'cubic-bezier(.2,.6,.3,1)', ...opts }
    );

  const go = async (to) => {
    if (switching.current || to === mode) return;
    setError('');
    if (reduced) { setMode(to); return; }
    switching.current = true;
    const p = await toOctagon();
    // 4. anel de luz pulsa a partir do logo
    await ringPulse().finished;
    // 5. troca o formulário (o efeito acima completa a volta)
    pending.current = p;
    setMode(to);
    setFlip((f) => f + 1);
  };

  /** Passos 1–3: o formulário se desfaz, o cartão vira octógono e os cantos viram o logo. */
  const toOctagon = async () => {
    const card = cardRef.current;
    const content = contentRef.current;
    const before = card.offsetHeight;
    const width = card.offsetWidth;

    // 1. o formulário se desfaz
    await content.animate([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(10px)' }], { duration: 220, fill: 'forwards' }).finished;
    content.style.opacity = '0';

    // 2. vira octógono
    const side = Math.min(width, 340);
    const oct = Math.round(side * 0.29);
    card.style.height = `${before}px`;
    const turn = card.animate(
      [{ clipPath: CARD, height: `${before}px` }, { clipPath: shape(oct, oct, oct, oct), height: `${side}px` }],
      { duration: 520, easing: EASE, fill: 'forwards' }
    );

    // 3. os cantos voam para o centro e viram o logo (dois triângulos com uma fresta)
    const box = card.getBoundingClientRect();
    const tx = box.left + box.width / 2;
    const ty = box.top + side / 2;
    const fly = (el, gap, lift = 0) => {
      const r = el.getBoundingClientRect();
      const dx = tx - (r.left + r.width / 2) + gap;
      const dy = ty - (r.top + r.height / 2) + gap + lift;
      return el.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(1.6)` }],
        { duration: 560, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'forwards' });
    };
    const f1 = fly(c1Ref.current, -4);
    const f2 = fly(c2Ref.current, 4, before - side);
    await turn.finished;
    return { side, oct, turn, f1, f2 };
  };

  // Entrar: o cartão fecha em octógono, o anel pulsa enquanto confere a senha.
  // Senha certa: o logo se expande e entra na ferramenta. Errada: volta a ser cartão com o aviso.
  const submit = async (e) => {
    e.preventDefault();
    if (switching.current) return;
    setBusy(true);
    setError('');
    if (reduced) {
      try { await login(email, password); } catch (err) { setError(err.message); setBusy(false); }
      return;
    }
    switching.current = true;
    const request = checkCredentials(email, password).then((r) => ({ ok: true, r }), (err) => ({ ok: false, err }));
    const p = await toOctagon();
    const loop = ringPulse({ duration: 900, iterations: Infinity });
    const [res] = await Promise.all([request, new Promise((ok) => setTimeout(ok, 700))]);
    loop.cancel();

    if (res.ok) {
      // final: anel forte + o cartão se abre em luz e some
      ringPulse({ duration: 650 });
      const logo = { duration: 650, easing: EASE, fill: 'forwards', composite: 'add' };
      c1Ref.current.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }], logo);
      c2Ref.current.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }], logo);
      await stageRef.current.animate(
        [{ opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }, { opacity: 0, transform: 'scale(1.12)', filter: 'blur(8px)' }],
        { duration: 520, delay: 180, easing: EASE, fill: 'forwards' }
      ).finished;
      finishLogin(res.r);
      return;
    }
    setError(res.err.message);
    setBusy(false);
    pending.current = p;
    setFlip((f) => f + 1);
  };

  return (
    <div className="login">
      <div className="login-stage" ref={stageRef}>
        <div className="login-corner c1" ref={c1Ref} />
        <div className="login-corner c2" ref={c2Ref} />
        <div className="login-wrap">
          <section className="login-card" ref={cardRef}>
            <div className="login-ring" ref={ringRef} />
            <div ref={contentRef}>
              {mode === 'login' ? (
                <>
                  <div className="login-brand">
                    <img src="/icons/icon-192.png" alt="" />
                    <div><b>Barbearia Mesquita</b><small>Clube de assinatura</small></div>
                  </div>
                  <h1>Bem-vindo <em>de volta</em></h1>
                  <p className="lead">Entre para acompanhar os cortes da semana.</p>
                  <form onSubmit={submit}>
                    {error && <div className="alert red" style={{ marginBottom: 6 }}>{error}</div>}
                    <label className="login-field">
                      E-mail ou telefone
                      <div className="login-input">{ICON.user}
                        <input autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" required />
                      </div>
                    </label>
                    <label className="login-field">
                      Senha
                      <div className="login-input">{ICON.lock}
                        <input type="password" autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required />
                      </div>
                    </label>
                    <div className="login-row">
                      <button type="button" className="login-link" onClick={() => go('help')}>Esqueci a senha</button>
                    </div>
                    <button className="btn primary block" disabled={busy}>{busy ? 'Entrando…' : 'Entrar →'}</button>
                  </form>
                  <div className="login-foot">Acesso de administrador, colaborador ou cliente.</div>
                </>
              ) : (
                <>
                  <div className="login-brand">
                    <img src="/icons/icon-192.png" alt="" />
                    <div><b>Barbearia Mesquita</b><small>Clube de assinatura</small></div>
                  </div>
                  <h1>Esqueceu a <em>senha?</em></h1>
                  <p className="lead">Sem problema — a barbearia redefine para você.</p>
                  <ol className="login-steps">
                    <li><b>1</b><span>Fale com a Barbearia Mesquita (no balcão ou pelo WhatsApp).</span></li>
                    <li><b>2</b><span>Peça uma senha nova para o seu e-mail ou telefone cadastrado.</span></li>
                    <li><b>3</b><span>Entre com a senha nova e, se quiser, troque em <i>Minha conta</i>.</span></li>
                  </ol>
                  <button className="btn primary block" onClick={() => go('login')}>Voltar para entrar</button>
                  <div className="login-foot">Primeiro acesso? Seu login é o e-mail ou telefone cadastrado na barbearia.</div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
