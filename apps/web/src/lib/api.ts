import type { SessionWorkspace } from '@caisse/types';

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '');
const API_BASE_URL =
  configuredApiUrl ||
  (typeof window === 'undefined'
    ? 'http://localhost:3000'
    : `${window.location.protocol}//${window.location.hostname}:3000`);

export type Product = {
  id: number;
  name: string;
  price: number;
  barcode: string;
  category: string | null;
  stock: number | null;
  imageUrl: string | null;
};

export type ProductInput = Omit<Product, 'id' | 'imageUrl'>;

export type Sale = {
  id: string;
  companyId: string;
  branchId: string;
  amount: number;
  currency: string;
  status: 'pending' | 'completed' | 'cancelled';
  createdAt: string;
};

export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  workspace: SessionWorkspace;
};

async function apiRequest<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...init.headers,
      },
    });
  } catch {
    throw new Error(`Backend injoignable à ${API_BASE_URL}. Vérifiez que le serveur est démarré.`);
  }

  if (!response.ok) {
    const body = await response.text();
    let message = '';
    try {
      const parsed = JSON.parse(body) as { message?: string | string[] };
      message = Array.isArray(parsed.message) ? parsed.message.join(', ') : (parsed.message ?? '');
    } catch {
      message = body;
    }
    throw new Error(message || `Erreur API (${response.status})`);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function loginToBackend(email: string, password: string): Promise<LoginResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, channel: 'web' }),
    });
  } catch {
    throw new Error(`Backend injoignable à ${API_BASE_URL}. Vérifiez que le serveur est démarré.`);
  }

  if (!response.ok) {
    const body = await response.text();
    let message = '';
    try {
      const parsed = JSON.parse(body) as { message?: string | string[] };
      message = Array.isArray(parsed.message) ? parsed.message.join(', ') : (parsed.message ?? '');
    } catch {
      message = body;
    }
    throw new Error(message || 'Identifiants invalides.');
  }

  return response.json() as Promise<LoginResponse>;
}

export const getProducts = (token: string) => apiRequest<Product[]>('/products', token);

export const createProduct = (token: string, product: ProductInput) =>
  apiRequest<Product>('/products', token, { method: 'POST', body: JSON.stringify(product) });

export const updateProduct = (token: string, id: number, product: ProductInput) =>
  apiRequest<Product>(`/products/${id}`, token, { method: 'PATCH', body: JSON.stringify(product) });

export const deleteProduct = (token: string, id: number) =>
  apiRequest<{ deleted: boolean }>(`/products/${id}`, token, { method: 'DELETE' });

export const uploadProductImage = (token: string, id: number, image: File) => {
  const body = new FormData();
  body.append('image', image);
  return apiRequest<Product>(`/products/${id}/image`, token, { method: 'POST', body });
};

export const deleteProductImage = (token: string, id: number) =>
  apiRequest<Product>(`/products/${id}/image`, token, { method: 'DELETE' });

export const getSales = (token: string) => apiRequest<Sale[]>('/sales', token);

export function getProductImageUrl(imageUrl: string | null): string | undefined {
  if (!imageUrl) return undefined;
  return /^https?:\/\//i.test(imageUrl)
    ? imageUrl
    : `${API_BASE_URL}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
}
