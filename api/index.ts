import type express from 'express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiExpressApp, normalizeVercelApiUrl } from '../src/server/app.ts';
import {
  flushServerlessGasPushIfNeeded,
  hasPendingServerlessGasFlush,
  isServerlessRuntime,
  setupDatabaseSync,
  syncFromGasIfServerlessIdle,
} from '../src/server/spreadsheetDb.ts';

export const config = {
  maxDuration: 30,
};

let cachedApp: express.Express | null = null;
let dbInitialized = false;
let coldStartSyncAttempted = false;

function getApp(): express.Express {
  if (!dbInitialized) {
    setupDatabaseSync();
    dbInitialized = true;
  }
  if (!cachedApp) {
    cachedApp = createApiExpressApp();
  }
  return cachedApp;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const normalizedUrl = normalizeVercelApiUrl(req.url);
    req.url = normalizedUrl;

    const app = getApp();

    // On first cold start of a Vercel instance, hydrate latest state from Google Sheets
    // unless this is a direct GAS bridge endpoint or sync/version (which syncs itself).
    const isGasBridgeEndpoint =
      normalizedUrl.startsWith('/api/database/gas-export') ||
      normalizedUrl.startsWith('/api/database/gas-import') ||
      normalizedUrl.startsWith('/api/sync/version');

    if (isServerlessRuntime() && !coldStartSyncAttempted && !isGasBridgeEndpoint) {
      coldStartSyncAttempted = true;
      await syncFromGasIfServerlessIdle(0, 3500);
    }

    // Ensure mutating serverless requests flush updates to Google Sheets before the Lambda freezes.
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      let flushHandled = false;
      const origEnd = res.end.bind(res);
      res.end = ((...args: unknown[]) => {
        if (!flushHandled && hasPendingServerlessGasFlush()) {
          flushHandled = true;
          void flushServerlessGasPushIfNeeded(8000).finally(() => {
            origEnd(...(args as Parameters<typeof res.end>));
          });
          return res;
        }
        return origEnd(...(args as Parameters<typeof res.end>));
      }) as typeof res.end;
    }

    await new Promise<void>((resolve) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      app(req as express.Request, res as express.Response);
    });
  } catch (err) {
    if (!res.headersSent) {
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
