import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  api,
  clearSessionTokens,
  getRefreshToken,
  getToken,
  REFRESH_KEY,
  refreshAccessToken,
  setSessionTokens,
  setUnauthorizedHandler,
  TOKEN_KEY,
} from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSessionTokens();
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    const boot = async () => {
      if (!getToken() && !getRefreshToken()) {
        setBooting(false);
        return;
      }
      try {
        if (!getToken()) {
          const refreshed = await refreshAccessToken();
          if (!refreshed) {
            if (active) setUser(null);
            return;
          }
        }
        const data = await api.get('/api/auth/me');
        if (active) setUser(data.user);
      } catch (error) {
        if (!active) return;
        if (error?.status === 401 || error?.status === 403) clearSessionTokens();
        setUser(null);
      } finally {
        if (active) setBooting(false);
      }
    };
    boot();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onStorage = (event) => {
      if (event.key && event.key !== TOKEN_KEY && event.key !== REFRESH_KEY) return;
      if (!getToken() && !getRefreshToken()) {
        clearSessionTokens();
        setUser(null);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const login = useCallback(async (email, password) => {
    const data = await api.post('/api/auth/login', { email, password });
    if (!data?.accessToken || !data?.refreshToken || !data?.user) {
      throw new Error('The sign-in response was incomplete. Please try again.');
    }
    setSessionTokens(data);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      /* the session may already be revoked or unreachable */
    } finally {
      clearSessionTokens();
      setUser(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    const data = await api.get('/api/auth/me');
    setUser(data.user);
    return data.user;
  }, []);

  const value = useMemo(
    () => ({ user, booting, login, logout, refresh }),
    [user, booting, login, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
