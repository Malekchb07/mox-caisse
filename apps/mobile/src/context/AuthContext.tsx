import { createContext, ReactNode, useContext, useMemo, useState } from 'react';
import type { SessionWorkspace } from '@caisse/types';

import { loginToBackend } from '../../lib/api';

type AuthContextValue = {
  loggedIn: boolean;
  token: string;
  workspace: SessionWorkspace | null;
  isAuthenticating: boolean;
  login: (companyCode: string, email: string, password: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState('');
  const [workspace, setWorkspace] = useState<SessionWorkspace | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const login = async (companyCode: string, email: string, password: string) => {
    setIsAuthenticating(true);
    try {
      const response = await loginToBackend(companyCode, email, password);
      setToken(response.accessToken);
      setWorkspace(response.workspace);
    } finally {
      setIsAuthenticating(false);
    }
  };

  const logout = () => {
    setToken('');
    setWorkspace(null);
  };

  const value = useMemo(
    () => ({
      loggedIn: Boolean(workspace && token),
      token,
      workspace,
      isAuthenticating,
      login,
      logout,
    }),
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
