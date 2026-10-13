import Constants from 'expo-constants';
import type { SessionWorkspace } from '@caisse/types';

const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
const expoHost = Constants.expoConfig?.hostUri?.split(':')[0];
const API_BASE_URL = (configuredApiUrl || `http://${expoHost || 'localhost'}:3000`).replace(/\/+$/, '');

async function fetchApi(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE_URL}${path}`, init);
  } catch (error) {
    const detail = error instanceof Error ? ` (${error.message})` : '';
    throw new Error(
      `Backend injoignable à ${API_BASE_URL}. Vérifiez que le téléphone et le backend sont accessibles sur le même réseau.${detail}`,
    );
  }
}

export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  workspace: SessionWorkspace;
};

export async function loginToBackend(email: string, password: string): Promise<LoginResponse> {
  const response = await fetchApi('/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password, channel: 'mobile' }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Login failed');
  }

  return response.json() as Promise<LoginResponse>;
}

export async function createSale(payload: unknown, token: string) {
  const response = await fetchApi('/sales', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Unable to create sale');
  }

  return response.json();
}
