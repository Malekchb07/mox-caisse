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
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { SessionWorkspace } from '@caisse/types';

import { ApiRequestError, loginToBackend, refreshSession, setApiSessionBranch } from '../../lib/api';

type AuthContextValue = {
  loggedIn: boolean;
  /** Vrai tant que la session enregistrée sur l'appareil est en cours de restauration. */
  restoring: boolean;
  token: string;
  workspace: SessionWorkspace | null;
  isAuthenticating: boolean;
  login: (companyCode: string, email: string, password: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * La session est conservée dans le stockage chiffré du téléphone (Keystore /
 * Keychain) : un redémarrage de l'application, même sans réseau, ne bloque plus
 * la caisse. Le jeton d'accès (15 min) est renouvelé automatiquement.
 */
const SESSION_KEY = 'caisse.session.v1';
const REFRESH_EVERY_MS = 10 * 60 * 1000;
const RETRY_AFTER_NETWORK_ERROR_MS = 30 * 1000;

type StoredSession = { accessToken: string; refreshToken: string; workspace: SessionWorkspace };

async function readStoredSession(): Promise<StoredSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof parsed.refreshToken !== 'string' || !parsed.workspace) return null;
    return {
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : '',
      refreshToken: parsed.refreshToken,
      workspace: parsed.workspace,
    };
  } catch {
    return null;
  }
}

async function writeStoredSession(session: StoredSession | null): Promise<void> {
  try {
    if (session) await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
    else await SecureStore.deleteItemAsync(SESSION_KEY);
  } catch {
    // Stockage indisponible : la session reste valable en mémoire.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState('');
  const [workspace, setWorkspace] = useState<SessionWorkspace | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [restoring, setRestoring] = useState(true);
  // La caisse mémorisée sur le téléphone n'est utilisée que pour son établissement.
  setApiSessionBranch(workspace?.branch.id ?? null);
  const refreshTokenRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshingRef = useRef(false);

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const logout = useCallback(() => {
    clearTimer();
    refreshTokenRef.current = null;
    setToken('');
    setWorkspace(null);
    void writeStoredSession(null);
  }, []);

  const refreshNow = useCallback(async () => {
    const refreshToken = refreshTokenRef.current;
    if (!refreshToken || refreshingRef.current) return;
    refreshingRef.current = true;
    clearTimer();
    try {
      const renewed = await refreshSession(refreshToken);
      if (refreshTokenRef.current !== refreshToken) return; // déconnecté entre-temps
      setToken(renewed.accessToken);
      setWorkspace(renewed.workspace);
      await writeStoredSession({ ...renewed, refreshToken });
      timerRef.current = setTimeout(() => void refreshNow(), REFRESH_EVERY_MS);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        // Jeton de rafraîchissement expiré (7 jours) ou compte supprimé.
        logout();
        return;
      }
      // Réseau indisponible : la caisse continue hors ligne, on réessaie.
      timerRef.current = setTimeout(() => void refreshNow(), RETRY_AFTER_NETWORK_ERROR_MS);
    } finally {
      refreshingRef.current = false;
    }
  }, [logout]);

  useEffect(() => {
    let cancelled = false;
    void readStoredSession().then((stored) => {
      if (cancelled) return;
      if (stored) {
        refreshTokenRef.current = stored.refreshToken;
        setToken(stored.accessToken);
        setWorkspace(stored.workspace);
        void refreshNow();
      }
      setRestoring(false);
    });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshNow();
    });
    return () => {
      cancelled = true;
      subscription.remove();
      clearTimer();
    };
  }, [refreshNow]);

  const login = useCallback(
    async (companyCode: string, email: string, password: string) => {
      setIsAuthenticating(true);
      try {
        const response = await loginToBackend(companyCode, email, password);
        refreshTokenRef.current = response.refreshToken;
        setToken(response.accessToken);
        setWorkspace(response.workspace);
        await writeStoredSession({
          accessToken: response.accessToken,
          refreshToken: response.refreshToken,
          workspace: response.workspace,
        });
        clearTimer();
        timerRef.current = setTimeout(() => void refreshNow(), REFRESH_EVERY_MS);
      } finally {
        setIsAuthenticating(false);
      }
    },
    [refreshNow],
  );

  const value = useMemo(
    () => ({
      loggedIn: Boolean(workspace && token),
      restoring,
      token,
      workspace,
      isAuthenticating,
      login,
      logout,
    }),
    [token, workspace, isAuthenticating, restoring, login, logout],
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
