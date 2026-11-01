import Constants from 'expo-constants';
import type { SessionWorkspace } from '@caisse/types';

import type { Product } from '../src/types';

const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
const expoHost = Constants.expoConfig?.hostUri?.split(':')[0];
const API_BASE_URL = (configuredApiUrl || `http://${expoHost || 'localhost'}:3000`).replace(
  /\/+$/,
  '',
);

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

export type ProductPayload = Pick<Product, 'name' | 'price' | 'barcode' | 'category' | 'stock'>;

async function readApiError(response: Response, fallback: string): Promise<Error> {
  const body = await response.json().catch(() => null);
  const message =
    body && typeof body === 'object' && 'message' in body
      ? body.message
      : await response.text().catch(() => '');
  return new Error(typeof message === 'string' && message ? message : fallback);
}

export async function getProducts(token: string): Promise<Product[]> {
  const response = await fetchApi('/products', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de charger les produits.');
  return response.json() as Promise<Product[]>;
}

export async function createProduct(payload: ProductPayload, token: string): Promise<Product> {
  const response = await fetchApi('/products', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’enregistrer le produit.');
  return response.json() as Promise<Product>;
}

export async function updateProduct(
  id: number,
  payload: ProductPayload,
  token: string,
): Promise<Product> {
  const response = await fetchApi(`/products/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de modifier le produit.');
  return response.json() as Promise<Product>;
}

export async function deleteProduct(id: number, token: string): Promise<void> {
  const response = await fetchApi(`/products/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de supprimer le produit.');
}

export async function uploadProductImage(
  id: number,
  asset: { uri: string; fileName?: string | null; mimeType?: string | null },
  token: string,
): Promise<Product> {
  const extension =
    asset.mimeType === 'image/png' ? 'png' : asset.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const form = new FormData();
  form.append('image', {
    uri: asset.uri,
    name: asset.fileName ?? `product.${extension}`,
    type: asset.mimeType ?? 'image/jpeg',
  } as unknown as Blob);
  const response = await fetchApi(`/products/${id}/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’envoyer la photo.');
  return response.json() as Promise<Product>;
}

export async function deleteProductImage(id: number, token: string): Promise<Product> {
  const response = await fetchApi(`/products/${id}/image`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de supprimer la photo.');
  return response.json() as Promise<Product>;
}

export function getProductImageUrl(imageUrl: string | null | undefined): string | undefined {
  if (!imageUrl) return undefined;
  return /^https?:\/\//i.test(imageUrl)
    ? imageUrl
    : `${API_BASE_URL}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
}

export async function getCompanyBranding(companyCode: string): Promise<{ name: string } | null> {
  const response = await fetchApi(`/auth/branding/${encodeURIComponent(companyCode)}`, {
    method: 'GET',
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Unable to load company branding');
  }
  return response.json() as Promise<{ name: string }>;
}

export async function loginToBackend(
  companyCode: string,
  email: string,
  password: string,
): Promise<LoginResponse> {
  const response = await fetchApi('/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ companyCode, email, password, channel: 'mobile' }),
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
