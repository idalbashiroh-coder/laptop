import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiRouter } from './apiRoutes.ts';

/**
 * Normalizes Vercel rewrite URLs (`/api/index?__path=auth/status&x=1`)
 * back to standard API paths (`/api/auth/status?x=1`) for routing.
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

export function createApiRequestHandler(): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const router = createApiRouter();
  return async (req: IncomingMessage, res: ServerResponse) => {
    await router.handle(req, res, '/api');
  };
}
