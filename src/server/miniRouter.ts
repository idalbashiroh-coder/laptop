import type { IncomingMessage, ServerResponse } from 'node:http';

export interface MiniRequest {
  raw: IncomingMessage;
  method: string;
  url: string;
  pathname: string;
  headers: Record<string, string | string[] | undefined>;
  params: Record<string, string>;
  query: Record<string, string | string[] | undefined>;
  body: Record<string, any>;
  protocol: string;
  get(name: string): string | undefined;
  [key: string]: any;
}

export interface MiniResponse {
  raw: ServerResponse;
  statusCode: number;
  status(code: number): MiniResponse;
  setHeader(name: string, value: string | number | readonly string[]): MiniResponse;
  json(payload: unknown): void;
  send(payload: unknown): void;
}

export type MiniNextFunction = (err?: unknown) => void;
export type MiniRouteHandler = (req: MiniRequest, res: MiniResponse, next: MiniNextFunction) => unknown;
export type MiniErrorHandler = (err: unknown, req: MiniRequest, res: MiniResponse, next: MiniNextFunction) => unknown;

interface CompiledRoute {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  regex: RegExp;
  paramNames: string[];
  handlers: MiniRouteHandler[];
}

function compileRoutePath(pattern: string): { regex: RegExp; paramNames: string[] } {
  const paramNames: string[] = [];
  const normalized = pattern.startsWith('/') ? pattern : `/${pattern}`;
  if (normalized === '/') {
    return { regex: /^\/?$/, paramNames };
  }
  const parts = normalized.split('/').filter(Boolean);
  const regexParts = parts.map((segment) => {
    if (segment.startsWith(':')) {
      paramNames.push(segment.slice(1));
      return '([^/]+)';
    }
    return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return {
    regex: new RegExp(`^/${regexParts.join('/')}/?$`),
    paramNames,
  };
}

export function createMiniResponse(raw: ServerResponse): MiniResponse {
  const res: MiniResponse = {
    raw,
    get statusCode() {
      return raw.statusCode;
    },
    set statusCode(code: number) {
      raw.statusCode = code;
    },
    status(code: number) {
      raw.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      raw.setHeader(name, value);
      return res;
    },
    json(payload: unknown) {
      if (!raw.headersSent && !raw.getHeader('Content-Type')) {
        raw.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      if (!raw.writableEnded) {
        raw.end(JSON.stringify(payload));
      }
    },
    send(payload: unknown) {
      if (payload === null || payload === undefined) {
        if (!raw.writableEnded) raw.end('');
        return;
      }
      if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
        if (!raw.headersSent && !raw.getHeader('Content-Type')) {
          raw.setHeader('Content-Type', 'text/plain; charset=utf-8');
        }
        if (!raw.writableEnded) raw.end(payload);
        return;
      }
      res.json(payload);
    },
  };
  return res;
}

export async function parseJsonBody(req: IncomingMessage, maxBytes = 4 * 1024 * 1024): Promise<Record<string, any>> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return {};
  }

  // Only inspect pre-parsed body if the stream was already consumed (e.g., upstream middleware/runtime)
  if (req.readableEnded) {
    const preParsed = (req as unknown as { body?: unknown }).body;
    if (preParsed && typeof preParsed === 'object') {
      return preParsed as Record<string, any>;
    }
    if (typeof preParsed === 'string' && preParsed.trim()) {
      return JSON.parse(preParsed) as Record<string, any>;
    }
    return {};
  }

  const rawText = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(new Error('Ukuran payload JSON melebihi batas 4 MB.'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      reject(err);
    });
  });

  if (!rawText.trim()) return {};
  const parsed = JSON.parse(rawText) as unknown;
  if (parsed && typeof parsed === 'object') {
    return parsed as Record<string, any>;
  }
  return {};
}

export class MiniRouter {
  private routes: CompiledRoute[] = [];
  private fallbackMiddlewares: MiniRouteHandler[] = [];
  private errorMiddlewares: MiniErrorHandler[] = [];

  get(pathPattern: string, ...handlers: MiniRouteHandler[]): void {
    this.addRoute('GET', pathPattern, handlers);
  }

  post(pathPattern: string, ...handlers: MiniRouteHandler[]): void {
    this.addRoute('POST', pathPattern, handlers);
  }

  put(pathPattern: string, ...handlers: MiniRouteHandler[]): void {
    this.addRoute('PUT', pathPattern, handlers);
  }

  delete(pathPattern: string, ...handlers: MiniRouteHandler[]): void {
    this.addRoute('DELETE', pathPattern, handlers);
  }

  use(fn: MiniRouteHandler | MiniErrorHandler): void {
    if (fn.length >= 4) {
      this.errorMiddlewares.push(fn as MiniErrorHandler);
    } else {
      this.fallbackMiddlewares.push(fn as MiniRouteHandler);
    }
  }

  private addRoute(method: CompiledRoute['method'], pathPattern: string, handlers: MiniRouteHandler[]): void {
    const { regex, paramNames } = compileRoutePath(pathPattern);
    this.routes.push({ method, regex, paramNames, handlers });
  }

  async handle(rawReq: IncomingMessage, rawRes: ServerResponse, basePrefix = '/api'): Promise<void> {
    const res = createMiniResponse(rawRes);
    const fullUrl = (rawReq as unknown as { originalUrl?: string }).originalUrl || rawReq.url || '/';
    const parsedUrl = new URL(fullUrl, 'http://localhost');

    let routePath = parsedUrl.pathname;
    if (basePrefix && routePath.startsWith(basePrefix)) {
      routePath = routePath.slice(basePrefix.length) || '/';
    }
    if (!routePath.startsWith('/')) {
      routePath = `/${routePath}`;
    }

    const query: Record<string, string | string[] | undefined> = {};
    for (const [key, value] of parsedUrl.searchParams.entries()) {
      const existing = query[key];
      if (existing === undefined) {
        query[key] = value;
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        query[key] = [existing, value];
      }
    }

    const headers = rawReq.headers as Record<string, string | string[] | undefined>;
    const xProto = headers['x-forwarded-proto'];
    const protoRaw = Array.isArray(xProto) ? xProto[0] : xProto;
    const protocol = protoRaw ? String(protoRaw).split(',')[0].trim() : 'http';

    const req: MiniRequest = {
      raw: rawReq,
      method: (rawReq.method ?? 'GET').toUpperCase(),
      url: fullUrl,
      pathname: routePath,
      headers,
      params: {},
      query,
      body: {},
      protocol,
      get(name: string) {
        const val = headers[name.toLowerCase()];
        return Array.isArray(val) ? val[0] : val;
      },
    };

    if (req.method === 'OPTIONS') {
      rawRes.statusCode = 204;
      rawRes.end();
      return;
    }

    try {
      req.body = await parseJsonBody(rawReq);
    } catch (parseErr) {
      await this.runErrorHandlers(parseErr, req, res);
      return;
    }

    let matchedRoute: CompiledRoute | null = null;
    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const match = routePath.match(route.regex);
      if (match) {
        matchedRoute = route;
        const params: Record<string, string> = {};
        for (let i = 0; i < route.paramNames.length; i++) {
          params[route.paramNames[i]] = decodeURIComponent(match[i + 1] ?? '');
        }
        req.params = params;
        break;
      }
    }

    if (matchedRoute) {
      try {
        for (const fn of matchedRoute.handlers) {
          if (rawRes.writableEnded || rawRes.headersSent) return;
          let nextCalled = false;
          let nextErr: unknown;
          const next: MiniNextFunction = (err?: unknown) => {
            nextCalled = true;
            if (err !== undefined) nextErr = err;
          };
          await fn(req, res, next);
          if (nextErr !== undefined) {
            await this.runErrorHandlers(nextErr, req, res);
            return;
          }
          if (!nextCalled || rawRes.writableEnded || rawRes.headersSent) {
            return;
          }
        }
      } catch (routeErr) {
        await this.runErrorHandlers(routeErr, req, res);
        return;
      }
    }

    // Fallthrough middlewares (e.g. JSON 404 handler)
    try {
      for (const fn of this.fallbackMiddlewares) {
        if (rawRes.writableEnded || rawRes.headersSent) return;
        let nextCalled = false;
        let nextErr: unknown;
        await fn(req, res, (err?: unknown) => {
          nextCalled = true;
          if (err !== undefined) nextErr = err;
        });
        if (nextErr !== undefined) {
          await this.runErrorHandlers(nextErr, req, res);
          return;
        }
        if (!nextCalled || rawRes.writableEnded || rawRes.headersSent) {
          return;
        }
      }
    } catch (fallbackErr) {
      await this.runErrorHandlers(fallbackErr, req, res);
      return;
    }

    if (!rawRes.writableEnded && !rawRes.headersSent) {
      res.status(404).json({
        success: false,
        message: 'Endpoint API tidak ditemukan.',
        data: null,
        timestamp: new Date().toISOString(),
      });
    }
  }

  private async runErrorHandlers(err: unknown, req: MiniRequest, res: MiniResponse): Promise<void> {
    if (res.raw.writableEnded || res.raw.headersSent) return;
    for (const errFn of this.errorMiddlewares) {
      try {
        let nextCalled = false;
        await errFn(err, req, res, () => {
          nextCalled = true;
        });
        if (!nextCalled || res.raw.writableEnded || res.raw.headersSent) {
          return;
        }
      } catch {
        break;
      }
    }
    if (!res.raw.writableEnded && !res.raw.headersSent) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Terjadi kesalahan internal server.',
        data: null,
        timestamp: new Date().toISOString(),
      });
    }
  }
}

export function createMiniRouter(): MiniRouter {
  return new MiniRouter();
}
