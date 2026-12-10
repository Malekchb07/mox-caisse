import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { SessionWorkspace } from '@caisse/types';

import { loginToBackend, refreshSession, SessionExpiredError } from '../lib/api';

const STORAGE_KEY = 'caisse.session';
/** Le jeton d'accès dure 15 minutes : on le renouvelle avant son expiration. */
const REFRESH_EVERY_MS = 10 * 60 * 1000;
const RETRY_AFTER_NETWORK_ERROR_MS = 30 * 1000;

type StoredSession = {
  token: string;
  refreshToken?: string;
  workspace: SessionWorkspace;
};

type AuthContextValue = {
  token: string;
  workspace: SessionWorkspace | null;
  isAuthenticating: boolean;
  login: (email: string, password: string) => Promise<SessionWorkspace>;
  logout: () => void;
};

function readStoredSession(): StoredSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

function writeStoredSession(session: StoredSession | null) {
  if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else sessionStorage.removeItem(STORAGE_KEY);
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [stored] = useState(readStoredSession);
  const [token, setToken] = useState(stored?.token ?? '');
  const [workspace, setWorkspace] = useState<SessionWorkspace | null>(stored?.workspace ?? null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const refreshTokenRef = useRef<string | null>(stored?.refreshToken ?? null);
  const timerRef = useRef<number | null>(null);
  const refreshingRef = useRef(false);

  const clearTimer = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const logout = useCallback(() => {
    clearTimer();
    refreshTokenRef.current = null;
    setToken('');
    setWorkspace(null);
    writeStoredSession(null);
  }, []);

  const refreshNow = useCallback(async () => {
    const refreshToken = refreshTokenRef.current;
    if (!refreshToken || refreshingRef.current) return;
    refreshingRef.current = true;
    clearTimer();
    try {
      const renewed = await refreshSession(refreshToken);
      if (refreshTokenRef.current !== refreshToken) return;
      setToken(renewed.accessToken);
      setWorkspace(renewed.workspace);
      writeStoredSession({ token: renewed.accessToken, refreshToken, workspace: renewed.workspace });
      timerRef.current = window.setTimeout(() => void refreshNow(), REFRESH_EVERY_MS);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        logout();
        return;
      }
      timerRef.current = window.setTimeout(() => void refreshNow(), RETRY_AFTER_NETWORK_ERROR_MS);
    } finally {
      refreshingRef.current = false;
    }
  }, [logout]);

  useEffect(() => {
    // Session ouverte avant cette version (sans jeton de rafraîchissement) : reconnexion.
    if (stored && !stored.refreshToken) logout();
    else if (stored) void refreshNow();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimer();
    };
  }, [stored, refreshNow, logout]);

  const login = useCallback(
    async (email: string, password: string) => {
      setIsAuthenticating(true);
      try {
        const response = await loginToBackend(email, password);
        refreshTokenRef.current = response.refreshToken;
        setToken(response.accessToken);
        setWorkspace(response.workspace);
        writeStoredSession({
          token: response.accessToken,
          refreshToken: response.refreshToken,
          workspace: response.workspace,
        });
        clearTimer();
        timerRef.current = window.setTimeout(() => void refreshNow(), REFRESH_EVERY_MS);
        return response.workspace;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [refreshNow],
  );

  const value = useMemo(
    () => ({ token, workspace, isAuthenticating, login, logout }),
    [token, workspace, isAuthenticating, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}

export function useWorkspace(): SessionWorkspace {
  const { workspace } = useAuth();
  if (!workspace) {
    throw new Error('useWorkspace requires an authenticated session');
  }
  return workspace;
}
