import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { invalidateCatalog } from './components/useCatalog.js';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) { setReady(true); return; }
    api('/auth/me')
      .then((r) => setUser(r.user))
      .catch((e) => { if (e.status === 401) setToken(null); })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const out = () => { setToken(null); setUser(null); };
    window.addEventListener('mesquita:logout', out);
    return () => window.removeEventListener('mesquita:logout', out);
  }, []);

  // checkCredentials valida sem entrar ainda (a tela de login anima antes);
  // finishLogin efetiva a sessão.
  const checkCredentials = useCallback(
    (email, password) => api('/auth/login', { method: 'POST', body: { email, password } }),
    []
  );
  const finishLogin = useCallback((r) => {
    invalidateCatalog(); // catálogo muda conforme o perfil (barbeiro não vê valores)
    setToken(r.token);
    setUser(r.user);
  }, []);
  const login = useCallback(async (email, password) => {
    const r = await checkCredentials(email, password);
    finishLogin(r);
    return r.user;
  }, [checkCredentials, finishLogin]);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    invalidateCatalog();
    setToken(null);
    setUser(null);
  }, []);

  return <AuthCtx.Provider value={{ user, ready, login, logout, checkCredentials, finishLogin }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

export const ROLE_LABEL = { admin: 'Administrador', collaborator: 'Colaborador', client: 'Cliente' };
