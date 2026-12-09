import type { ApiResponse } from '../shared/types.ts';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
  } = {}
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await response.text();
  let json: ApiResponse<T> | null = null;
  if (rawText) {
    try {
      json = JSON.parse(rawText) as ApiResponse<T>;
    } catch {
      json = null;
    }
  }

  if (!json || typeof json !== 'object') {
    const trimmed = rawText.trim().toLowerCase();
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      throw new Error(
        `Server mengembalikan halaman HTML (HTTP ${response.status}) alih-alih respon JSON API. Muat ulang halaman dan pastikan sesi masih aktif.`
      );
    }
    throw new Error(`Respon server tidak valid atau bukan JSON (HTTP ${response.status}).`);
  }

  if (!response.ok || !json.success) {
    throw new Error(json.message || `Permintaan gagal (${response.status})`);
  }
  return json;
}

export async function downloadAuthorizedFile(url: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error('Gagal mengunduh berkas dari server.');
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
