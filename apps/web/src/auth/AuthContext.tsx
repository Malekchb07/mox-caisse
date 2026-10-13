import { createContext, ReactNode, useContext, useMemo, useState } from 'react';
import type { SessionWorkspace } from '@caisse/types';

import { loginToBackend } from '../lib/api';

const STORAGE_KEY = 'caisse.session';

type StoredSession = {
  token: string;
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

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const stored = readStoredSession();
  const [token, setToken] = useState(stored?.token ?? '');
  const [workspace, setWorkspace] = useState<SessionWorkspace | null>(stored?.workspace ?? null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const login = async (email: string, password: string) => {
    setIsAuthenticating(true);
    try {
      const response = await loginToBackend(email, password);
      setToken(response.accessToken);
      setWorkspace(response.workspace);
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ token: response.accessToken, workspace: response.workspace }),
      );
      return response.workspace;
    } finally {
      setIsAuthenticating(false);
    }
  };

  const logout = () => {
    setToken('');
    setWorkspace(null);
    sessionStorage.removeItem(STORAGE_KEY);
  };

  const value = useMemo(
    () => ({ token, workspace, isAuthenticating, login, logout }),
    [token, workspace, isAuthenticating],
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
