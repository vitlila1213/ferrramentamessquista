import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';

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

  const login = useCallback(async (email, password) => {
    const r = await api('/auth/login', { method: 'POST', body: { email, password } });
    setToken(r.token);
    setUser(r.user);
    return r.user;
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setUser(null);
  }, []);

  return <AuthCtx.Provider value={{ user, ready, login, logout }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

export const ROLE_LABEL = { admin: 'Administrador', collaborator: 'Colaborador', client: 'Cliente' };
