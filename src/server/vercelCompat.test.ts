import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { normalizeVercelApiUrl } from './app.ts';
import handler from '../../api/index.ts';
import {
  createSession,
  getDbFilePath,
  getSessionUser,
  isServerlessRuntime,
  readWorkbook,
  revokeSession,
} from './spreadsheetDb.ts';

test('normalizeVercelApiUrl rewrites __path query back to /api/* routes while preserving query params', () => {
  assert.equal(normalizeVercelApiUrl('/api/index?__path=auth/status'), '/api/auth/status');
  assert.equal(
    normalizeVercelApiUrl('/api/index?__path=catalog&unit=SMA&search=asus'),
    '/api/catalog?unit=SMA&search=asus'
  );
  assert.equal(
    normalizeVercelApiUrl('/api/index?__path=/database/sheets&sheet=LAPTOP'),
    '/api/database/sheets?sheet=LAPTOP'
  );
  assert.equal(normalizeVercelApiUrl('/api/index?__path='), '/api');
  assert.equal(normalizeVercelApiUrl('/api/database/gas-export?mode=1'), '/api/database/gas-export?mode=1');
});

test('Vercel serverless handler serves JSON endpoints (GET, POST, 404) from /tmp storage and verifies stateless HMAC sessions', async () => {
  const prevVercel = process.env.VERCEL;
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevFetch = globalThis.fetch;
  const serverlessTmpDir = path.resolve(os.tmpdir(), 'albashiroh-db');
  const hadTmpDir = fs.existsSync(serverlessTmpDir);

  process.env.VERCEL = '1';
  process.env.SESSION_SECRET = 'test-vercel-session-secret-0123456789';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://script.google.com/')) {
      return new Response(JSON.stringify({ success: false, message: 'Mocked GAS offline in unit test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  const server = http.createServer((req, res) => {
    void handler(req, res);
  });

  try {
    assert.equal(isServerlessRuntime(), true);
    assert.ok(getDbFilePath().startsWith(serverlessTmpDir));

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Simulate Vercel rewrite /api/auth/status -> /api/index?__path=auth/status
    const statusRes = await prevFetch(`${baseUrl}/api/index?__path=auth/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { success: boolean; data: { worksheetCount: number } };
    assert.equal(statusJson.success, true);
    assert.equal(statusJson.data.worksheetCount, 16);

    // 2. Simulate /api/catalog?unit=SMA
    const catalogRes = await prevFetch(`${baseUrl}/api/index?__path=catalog&unit=SMA`);
    assert.equal(catalogRes.status, 200);
    const catalogJson = (await catalogRes.json()) as { success: boolean; data: { items: unknown[] } };
    assert.equal(catalogJson.success, true);
    assert.ok(Array.isArray(catalogJson.data.items));

    // 3. Simulate /api/sync/version
    const syncRes = await prevFetch(`${baseUrl}/api/index?__path=sync/version`);
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as { success: boolean; data: { version: string } };
    assert.equal(syncJson.success, true);
    assert.ok(typeof syncJson.data.version === 'string' && syncJson.data.version.length > 0);

    // 4. Simulate POST JSON body parsing (/api/auth/login with bad credentials must return structured JSON 401)
    const loginRes = await prevFetch(`${baseUrl}/api/index?__path=auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'nonexistent_user', password: 'wrongpassword' }),
    });
    assert.equal(loginRes.status, 401);
    const loginJson = (await loginRes.json()) as { success: boolean; message: string };
    assert.equal(loginJson.success, false);
    assert.match(loginJson.message, /salah/i);

    // 5. Unknown API route must return JSON 404 (not HTML)
    const notFoundRes = await prevFetch(`${baseUrl}/api/index?__path=nonexistent/route`);
    assert.equal(notFoundRes.status, 404);
    const notFoundJson = (await notFoundRes.json()) as { success: boolean; message: string };
    assert.equal(notFoundJson.success, false);
    assert.match(notFoundJson.message, /tidak ditemukan/i);

    // 6. Stateless HMAC session token works cleanly and resists tampering/revocation
    const wb = readWorkbook();
    const firstActiveUser = wb.sheets.USERS.find((u) => u.status_aktif);
    if (firstActiveUser) {
      const session = createSession(firstActiveUser.user_id);
      assert.ok(session.token.startsWith('v1.'));
      const resolved = getSessionUser(session.token, wb);
      assert.equal(resolved?.user_id, firstActiveUser.user_id);

      const tampered = `${session.token.slice(0, -4)}XXXX`;
      assert.equal(getSessionUser(tampered, wb), null);

      revokeSession(session.token);
      assert.equal(getSessionUser(session.token, wb), null);
    }

    // 7. Cross-instance check WITHOUT SESSION_SECRET env var
    delete process.env.SESSION_SECRET;
    const adminUser = wb.sheets.USERS.find((u) => u.status_aktif);
    if (adminUser) {
      const freshSession = createSession(adminUser.user_id);
      const meRes = await prevFetch(`${baseUrl}/api/index?__path=auth/me`, {
        headers: { Authorization: `Bearer ${freshSession.token}` },
      });
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as { success: boolean; data: { user: { user_id: string } } };
      assert.equal(meJson.success, true);
      assert.equal(meJson.data.user.user_id, adminUser.user_id);

      const gasToken = wb.sheets.PENGATURAN.find((p) => p.kunci === 'GAS_SYNC_TOKEN')?.nilai ?? '';
      if (gasToken) {
        const exportRes = await prevFetch(`${baseUrl}/api/index?__path=database/gas-export`, {
          headers: { 'X-GAS-Token': gasToken },
        });
        assert.equal(exportRes.status, 200);
        const exportJson = (await exportRes.json()) as { success: boolean; data: { sheets: Record<string, unknown[]> } };
        assert.equal(exportJson.success, true);
        assert.equal(Object.keys(exportJson.data.sheets).length, 16);
      }

      revokeSession(freshSession.token);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = prevFetch;
    if (prevVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = prevVercel;
    }
    if (prevSessionSecret === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = prevSessionSecret;
    }
    if (!hadTmpDir && fs.existsSync(serverlessTmpDir)) {
      fs.rmSync(serverlessTmpDir, { recursive: true, force: true });
    }
  }
});

test('api/index.ts compiles cleanly into a standalone ESM bundle with zero dynamic require crashes', async () => {
  const bundleOut = path.resolve(os.tmpdir(), `vercel-esm-check-${Date.now()}.mjs`);
  try {
    await esbuild({
      entryPoints: ['api/index.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundleOut,
    });
    const bundledCode = fs.readFileSync(bundleOut, 'utf8');
    assert.ok(bundledCode.length > 0);
    assert.equal(bundledCode.includes('node_modules/express'), false);
  } finally {
    if (fs.existsSync(bundleOut)) {
      fs.rmSync(bundleOut, { force: true });
    }
  }
});
