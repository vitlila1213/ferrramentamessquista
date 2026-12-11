import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth, ROLE_LABEL } from './auth.jsx';
import { Avatar, Icon, Modal } from './ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Agenda from './pages/Agenda.jsx';
import Clients from './pages/Clients.jsx';
import ClientDetail from './pages/ClientDetail.jsx';
import Catalog from './pages/Catalog.jsx';
import Reports from './pages/Reports.jsx';
import Team from './pages/Team.jsx';
import TeamMember from './pages/TeamMember.jsx';
import Settings from './pages/Settings.jsx';
import ClientHome from './pages/ClientHome.jsx';
import Earnings from './pages/Earnings.jsx';

// Seções da lateral por perfil
const NAV = {
  admin: [
    { section: 'PRINCIPAL', items: [
      { to: '/', label: 'Painel', icon: 'dashboard', end: true },
      { to: '/agenda', label: 'Agenda', icon: 'calendar' },
      { to: '/clientes', label: 'Clientes', icon: 'users' },
      { to: '/relatorios', label: 'Relatórios', icon: 'report' },
    ] },
    { section: 'GESTÃO', items: [
      { to: '/catalogo', label: 'Catálogo', icon: 'box' },
      { to: '/equipe', label: 'Equipe', icon: 'team' },
      { to: '/config', label: 'Configurações', icon: 'settings' },
    ] },
  ],
  collaborator: [
    { section: 'PRINCIPAL', items: [
      { to: '/', label: 'Minha agenda', icon: 'calendar', end: true },
      { to: '/clientes', label: 'Clientes', icon: 'users' },
      { to: '/ganhos', label: 'Meus ganhos', icon: 'money' },
    ] },
    { section: 'CONTA', items: [{ to: '/config', label: 'Conta', icon: 'settings' }] },
  ],
  client: [
    { section: 'PRINCIPAL', items: [{ to: '/', label: 'Meus cortes', icon: 'scissors', end: true }] },
    { section: 'CONTA', items: [{ to: '/config', label: 'Conta', icon: 'settings' }] },
  ],
};

const readPref = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1'; } catch { return d; } };
const savePref = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* ignore */ } };

/** Fundo de vidro único que escorrega até o item ativo (acompanha mudanças de largura). */
function useSlidingIndicator(listRef, indRef, watchRef, key) {
  const placed = useRef(false);
  const move = useCallback(() => {
    const list = listRef.current;
    const ind = indRef.current;
    if (!list || !ind) return;
    const el = list.querySelector('.active');
    if (!el) { ind.style.opacity = '0'; return; }
    if (!placed.current) ind.style.transition = 'none';
    Object.assign(ind.style, {
      opacity: '1',
      transform: `translate(${el.offsetLeft}px, ${el.offsetTop}px)`,
      width: `${el.offsetWidth}px`,
      height: `${el.offsetHeight}px`,
    });
    if (!placed.current) { ind.getBoundingClientRect(); ind.style.transition = ''; placed.current = true; }
  }, [listRef, indRef]);
  useLayoutEffect(move, [move, key]);
  useEffect(() => {
    const target = watchRef.current;
    if (!target || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(move);
    ro.observe(target);
    return () => ro.disconnect();
  }, [move, watchRef]);
}

function GlassSidebar({ groups, user, logout }) {
  const loc = useLocation();
  const [open, setOpen] = useState(() => readPref('mesquita_sb_open', true));
  const [tip, setTip] = useState(null);
  const sbRef = useRef(null);
  const listRef = useRef(null);
  const indRef = useRef(null);
  useSlidingIndicator(listRef, indRef, sbRef, loc.pathname);

  const toggle = useCallback(() => {
    setOpen((o) => { savePref('mesquita_sb_open', !o); return !o; });
    setTip(null);
  }, []);

  useEffect(() => {
    const k = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); toggle(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [toggle]);

  // dica flutuante só com a lateral recolhida
  const showTip = (e) => {
    const t = e.target.closest('[data-tip]');
    if (open || !t || !sbRef.current) return setTip(null);
    const r = t.getBoundingClientRect();
    setTip({ text: t.dataset.tip, key: t.dataset.key, left: sbRef.current.getBoundingClientRect().right + 12, top: r.top + r.height / 2 - 14 });
  };

  let i = 1;
  return (
    <div className="sb-wrap">
      <aside
        ref={sbRef}
        className={`sb ${open ? 'open' : ''}`}
        aria-label="Navegação principal"
        onPointerOver={showTip}
        onPointerLeave={() => setTip(null)}
        onFocus={showTip}
        onBlur={() => setTip(null)}
      >
        <div className="sb-head">
          <img className="sb-logo" src="/icons/icon-192.png" alt="" />
          <div className="sb-name" style={{ '--i': 0 }}><b>Barbearia Mesquita</b><small>Assinaturas</small></div>
          <button
            className="sb-toggle"
            onClick={toggle}
            aria-expanded={open}
            aria-label={open ? 'Recolher a lateral' : 'Abrir a lateral'}
            data-tip={open ? 'Recolher' : 'Abrir'}
            data-key="Ctrl B"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="m9 6 6 6-6 6" /></svg>
          </button>
        </div>

        <nav className="sb-list" ref={listRef}>
          <span className="sb-indicator pill-active" ref={indRef} />
          {groups.map((g) => (
            <div key={g.section} style={{ display: 'contents' }}>
              <div className="sb-section">{g.section}</div>
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} className="sb-item" data-tip={it.label}>
                  <Icon name={it.icon} />
                  <span className="sb-label" style={{ '--i': i++ }}>{it.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sb-foot">
          <button className="sb-item" onClick={logout} data-tip="Sair">
            <Icon name="logout" />
            <span className="sb-label" style={{ '--i': i++ }}>Sair</span>
          </button>
          <div className="sb-user" data-tip={user.name}>
            <Avatar name={user.name} />
            <div className="who" style={{ '--i': i }}>
              <b className="ellipsis">{user.name}</b>
              <small>{ROLE_LABEL[user.role]}</small>
            </div>
          </div>
        </div>
      </aside>
      <div className={`sb-tip ${tip ? 'on' : ''}`} style={tip ? { left: tip.left, top: tip.top } : undefined}>
        {tip?.text}{tip?.key && <kbd>{tip.key}</kbd>}
      </div>
    </div>
  );
}

function GlassBottomNav({ items, rest, onMore }) {
  const loc = useLocation();
  const listRef = useRef(null);
  const indRef = useRef(null);
  const restActive = rest.some((r) => loc.pathname.startsWith(r.to));
  useSlidingIndicator(listRef, indRef, listRef, `${loc.pathname}|${restActive}`);
  return (
    <nav className="gnav" ref={listRef} aria-label="Navegação">
      <span className="gnav-indicator pill-active" ref={indRef} />
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end={i.end}><Icon name={i.icon} />{i.label}</NavLink>
      ))}
      {rest.length > 0 && (
        <button className={restActive ? 'active' : ''} onClick={onMore}><Icon name="more" />Mais</button>
      )}
    </nav>
  );
}

function Shell({ children }) {
  const { user, logout } = useAuth();
  const [more, setMore] = useState(false);
  const groups = NAV[user.role];
  const all = groups.flatMap((g) => g.items);
  const primary = all.length > 5 ? all.slice(0, 4) : all;
  const rest = all.length > 5 ? all.slice(4) : [];

  return (
    <div className="app">
      <GlassSidebar groups={groups} user={user} logout={logout} />

      <div className="grow">
        <header className="topbar">
          <img src="/icons/icon-192.png" alt="" />
          <div className="grow">
            <div style={{ fontWeight: 700, fontSize: 15 }}>Barbearia Mesquita</div>
            <div className="tiny muted">{user.name} · {ROLE_LABEL[user.role]}</div>
          </div>
          <button className="btn ghost icon sm" onClick={logout} aria-label="Sair"><Icon name="logout" /></button>
        </header>
        <main className="main">{children}</main>
      </div>

      <GlassBottomNav items={primary} rest={rest} onMore={() => setMore(true)} />

      {more && (
        <Modal title="Mais opções" onClose={() => setMore(false)}>
          <div className="sheet-menu">
            {rest.map((i) => (
              <NavLink key={i.to} to={i.to} onClick={() => setMore(false)}><Icon name={i.icon} />{i.label}</NavLink>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function App() {
  const { user, ready } = useAuth();
  if (!ready) return <div className="empty">Carregando…</div>;
  if (!user) return <Login />;

  return (
    <Shell>
      <Routes>
        {user.role === 'admin' && (
          <>
            <Route path="/" element={<Dashboard />} />
            <Route path="/agenda" element={<Agenda />} />
            <Route path="/clientes" element={<Clients />} />
            <Route path="/clientes/:id" element={<ClientDetail />} />
            <Route path="/catalogo" element={<Catalog />} />
            <Route path="/relatorios" element={<Reports />} />
            <Route path="/equipe" element={<Team />} />
            <Route path="/equipe/:id" element={<TeamMember />} />
          </>
        )}
        {user.role === 'collaborator' && (
          <>
            <Route path="/" element={<Agenda />} />
            <Route path="/clientes" element={<Clients />} />
            <Route path="/ganhos" element={<Earnings />} />
          </>
        )}
        {user.role === 'client' && <Route path="/" element={<ClientHome />} />}
        <Route path="/config" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
