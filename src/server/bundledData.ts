import bundledGasConfigJson from '../../data/gas-connector-config.json' with { type: 'json' };
import bundledWorkbookJson from '../../data/DATABASE_KATALOG_PEMINJAMAN_LAPTOP_ALBASHIROH.json' with { type: 'json' };
import type { SpreadsheetWorkbook } from '../shared/types.ts';

export interface BundledGasConfig {
  syncToken?: string;
  webAppUrl?: string;
  autoSync?: boolean;
  lastSyncAt?: string;
  updatedAt?: string;
}

export function getBundledWorkbookSnapshot(): SpreadsheetWorkbook | null {
  if (!bundledWorkbookJson || typeof bundledWorkbookJson !== 'object') {
    return null;
  }
  return structuredClone(bundledWorkbookJson) as unknown as SpreadsheetWorkbook;
}

export function getBundledGasConfigSnapshot(): BundledGasConfig | null {
  if (!bundledGasConfigJson || typeof bundledGasConfigJson !== 'object') {
    return null;
  }
  return { ...(bundledGasConfigJson as BundledGasConfig) };
}
