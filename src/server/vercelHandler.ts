import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiRequestHandler, normalizeVercelApiUrl } from './app.ts';
import {
  flushServerlessGasPushIfNeeded,
  hasPendingServerlessGasFlush,
  hasServerlessGasHydrated,
  isServerlessRuntime,
  setupDatabaseSync,
  syncFromGasIfServerlessIdle,
} from './spreadsheetDb.ts';

let cachedHandler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null = null;
let dbInitialized = false;

function getHandler(): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  if (!dbInitialized) {
    setupDatabaseSync();
    dbInitialized = true;
  }
  if (!cachedHandler) {
    cachedHandler = createApiRequestHandler();
  }
  return cachedHandler;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const normalizedUrl = normalizeVercelApiUrl(req.url);
    req.url = normalizedUrl;
    (req as unknown as { originalUrl?: string }).originalUrl = normalizedUrl;

    const apiHandler = getHandler();

    // On a cold Vercel instance, hydrate latest state from Google Sheets (with bundled snapshot fallback)
    // unless this is a direct GAS bridge endpoint or sync/version (which syncs itself).
    const isGasBridgeEndpoint =
      normalizedUrl.startsWith('/api/database/gas-export') ||
      normalizedUrl.startsWith('/api/database/gas-import') ||
      normalizedUrl.startsWith('/api/sync/version');

    if (isServerlessRuntime() && !hasServerlessGasHydrated() && !isGasBridgeEndpoint) {
      await syncFromGasIfServerlessIdle(3000, 9200);
    }

    // Ensure mutating serverless requests flush updates to Google Sheets before the Lambda freezes.
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      let flushHandled = false;
      const origEnd = res.end.bind(res);
      res.end = ((...args: unknown[]) => {
        if (!flushHandled && hasPendingServerlessGasFlush()) {
          flushHandled = true;
          void flushServerlessGasPushIfNeeded(5000)
            .catch(() => undefined)
            .finally(() => {
              origEnd(...(args as Parameters<typeof res.end>));
            });
          return res;
        }
        return origEnd(...(args as Parameters<typeof res.end>));
      }) as typeof res.end;
    }

    await apiHandler(req, res);
  } catch (err) {
    if (!res.headersSent && !res.writableEnded) {
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan server serverless.';
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          message,
          data: null,
          timestamp: new Date().toISOString(),
        })
      );
    }
  }
}
