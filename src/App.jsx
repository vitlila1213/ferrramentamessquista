import { useState } from 'react';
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
import Settings from './pages/Settings.jsx';
import ClientHome from './pages/ClientHome.jsx';

const NAV = {
  admin: [
    { to: '/', label: 'Painel', icon: 'dashboard', end: true },
    { to: '/agenda', label: 'Agenda', icon: 'calendar' },
    { to: '/clientes', label: 'Clientes', icon: 'users' },
    { to: '/relatorios', label: 'Relatórios', icon: 'report' },
    { to: '/catalogo', label: 'Catálogo', icon: 'box' },
    { to: '/equipe', label: 'Equipe', icon: 'team' },
    { to: '/config', label: 'Configurações', icon: 'settings' },
  ],
  collaborator: [
    { to: '/', label: 'Agenda', icon: 'calendar', end: true },
    { to: '/clientes', label: 'Clientes', icon: 'users' },
    { to: '/config', label: 'Conta', icon: 'settings' },
  ],
  client: [
    { to: '/', label: 'Meus cortes', icon: 'scissors', end: true },
    { to: '/config', label: 'Conta', icon: 'settings' },
  ],
};

function Shell({ children }) {
  const { user, logout } = useAuth();
  const [more, setMore] = useState(false);
  const loc = useLocation();
  const items = NAV[user.role];
  const primary = items.length > 5 ? items.slice(0, 4) : items;
  const rest = items.length > 5 ? items.slice(4) : [];
  const restActive = rest.some((i) => loc.pathname.startsWith(i.to));

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <img src="/icons/icon-192.png" alt="" />
          <div><b>Barbearia Mesquita</b><span>Assinaturas</span></div>
        </div>
        {items.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className="navlink"><Icon name={i.icon} />{i.label}</NavLink>
        ))}
        <div className="spacer" />
        <div className="userbox">
          <Avatar name={user.name} />
          <div className="grow">
            <div className="ellipsis" style={{ fontWeight: 600 }}>{user.name}</div>
            <div className="tiny muted">{ROLE_LABEL[user.role]}</div>
          </div>
          <button className="btn ghost icon sm" onClick={logout} title="Sair" aria-label="Sair"><Icon name="logout" /></button>
        </div>
      </aside>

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

      <nav className="bottomnav">
        {primary.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end}><Icon name={i.icon} />{i.label}</NavLink>
        ))}
        {rest.length > 0 && (
          <button className={restActive ? 'active' : ''} onClick={() => setMore(true)}><Icon name="more" />Mais</button>
        )}
      </nav>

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
          </>
        )}
        {user.role === 'collaborator' && (
          <>
            <Route path="/" element={<Agenda />} />
            <Route path="/clientes" element={<Clients />} />
            <Route path="/clientes/:id" element={<ClientDetail />} />
          </>
        )}
        {user.role === 'client' && <Route path="/" element={<ClientHome />} />}
        <Route path="/config" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
