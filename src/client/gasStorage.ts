export interface ClientGasConnectionCache {
  webAppUrl: string;
  autoSync: boolean;
  savedAt: string;
}

const GAS_STORAGE_KEY = 'albashiroh_gas_connection_v1';

export function readClientGasConnectionCache(): ClientGasConnectionCache | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(GAS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ClientGasConnectionCache>;
    const url = typeof parsed.webAppUrl === 'string' ? parsed.webAppUrl.trim() : '';
    if (!url) return null;
    return {
      webAppUrl: url,
      autoSync: parsed.autoSync !== undefined ? Boolean(parsed.autoSync) : true,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    };
  } catch {
    return null;
  }
}

export function writeClientGasConnectionCache(params: { webAppUrl: string; autoSync: boolean }): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const cleanUrl = params.webAppUrl.trim();
    if (!cleanUrl) {
      window.localStorage.removeItem(GAS_STORAGE_KEY);
      return;
    }
    const payload: ClientGasConnectionCache = {
      webAppUrl: cleanUrl,
      autoSync: params.autoSync,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(GAS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota or private mode failures
  }
}

export function clearClientGasConnectionCache(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(GAS_STORAGE_KEY);
  } catch {
    // Ignore localStorage errors
  }
}
