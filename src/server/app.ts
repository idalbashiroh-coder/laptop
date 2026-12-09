import express from 'express';
import { createApiRouter } from './apiRoutes.ts';

/**
 * Normalizes Vercel rewrite URLs (`/api/index?__path=auth/status&x=1`)
 * back to standard API paths (`/api/auth/status?x=1`) for Express routing.
 */
export function normalizeVercelApiUrl(rawUrl: string | undefined): string {
  const input = rawUrl || '/api';
  const parsed = new URL(input, 'http://localhost');
  const rewritePath = parsed.searchParams.get('__path');
  if (rewritePath !== null) {
    parsed.searchParams.delete('__path');
    const cleanSubPath = rewritePath.replace(/^\/+/, '');
    const targetPath = cleanSubPath ? `/api/${cleanSubPath}` : '/api';
    const remainingQuery = parsed.searchParams.toString();
    return remainingQuery ? `${targetPath}?${remainingQuery}` : targetPath;
  }
  return `${parsed.pathname}${parsed.search}`;
}

export function createApiExpressApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  const jsonParser = express.json({ limit: '4mb' });
  app.use((req, res, next) => {
    const reqState = req as unknown as { _body?: boolean; readableEnded?: boolean };
    if (reqState._body || reqState.readableEnded) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  app.use('/api', createApiRouter());
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Permintaan API tidak valid.';
    res.status(400).json({
      success: false,
      message,
      data: null,
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}
