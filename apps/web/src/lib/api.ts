import type { SessionWorkspace } from '@caisse/types';

const API_BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  workspace: SessionWorkspace;
};

export async function loginToBackend(email: string, password: string): Promise<LoginResponse> {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, channel: 'web' }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Login failed');
  }

  return response.json() as Promise<LoginResponse>;
}
