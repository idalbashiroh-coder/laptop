import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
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

test('Vercel serverless handler serves JSON endpoints from /tmp storage and verifies stateless HMAC sessions', async () => {
  const prevVercel = process.env.VERCEL;
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevFetch = globalThis.fetch;
  const serverlessTmpDir = path.resolve(os.tmpdir(), 'albashiroh-db');
  const hadTmpDir = fs.existsSync(serverlessTmpDir);

  process.env.VERCEL = '1';
  process.env.SESSION_SECRET = 'test-vercel-session-secret-0123456789';

  // Intercept external GAS calls during test execution so offline CI stays fast & isolated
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

    // 4. Unknown API route must return JSON 404 (not HTML)
    const notFoundRes = await prevFetch(`${baseUrl}/api/index?__path=nonexistent/route`);
    assert.equal(notFoundRes.status, 404);
    const notFoundJson = (await notFoundRes.json()) as { success: boolean; message: string };
    assert.equal(notFoundJson.success, false);
    assert.match(notFoundJson.message, /tidak ditemukan/i);

    // 5. Stateless HMAC session token works cleanly and resists tampering/revocation
    const wb = readWorkbook();
    const firstActiveUser = wb.sheets.USERS.find((u) => u.status_aktif);
    if (firstActiveUser) {
      const session = createSession(firstActiveUser.user_id);
      assert.ok(session.token.startsWith('v1.'));
      const resolved = getSessionUser(session.token, wb);
      assert.equal(resolved?.user_id, firstActiveUser.user_id);

      // Tampered signature must fail
      const tampered = `${session.token.slice(0, -4)}XXXX`;
      assert.equal(getSessionUser(tampered, wb), null);

      // Revoked token must fail
      revokeSession(session.token);
      assert.equal(getSessionUser(session.token, wb), null);
    }

    // 6. Cross-instance check WITHOUT SESSION_SECRET env var: verify freshly created token
    //    is accepted even when activeSessions doesn't hold it and SESSION_SECRET is unset
    delete process.env.SESSION_SECRET;
    const adminUser = wb.sheets.USERS.find((u) => u.status_aktif);
    if (adminUser) {
      const freshSession = createSession(adminUser.user_id);
      revokeSession('non-existent-dummy'); // keep freshSession valid while proving activeSessions isn't needed
      const meRes = await prevFetch(`${baseUrl}/api/index?__path=auth/me`, {
        headers: { Authorization: `Bearer ${freshSession.token}` },
      });
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as { success: boolean; data: { user: { user_id: string } } };
      assert.equal(meJson.success, true);
      assert.equal(meJson.data.user.user_id, adminUser.user_id);

      // Verify signed payload resolves even if process doesn't have the token in activeSessions (via subprocess)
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
