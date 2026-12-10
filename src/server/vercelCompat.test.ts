import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { normalizeVercelApiUrl } from './app.ts';
import handler from './vercelHandler.ts';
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

    // 2. Simulate /api/catalog (must return bundled laptops even when GAS is offline)
    const catalogAllRes = await prevFetch(`${baseUrl}/api/index?__path=catalog&sort=kode`);
    assert.equal(catalogAllRes.status, 200);
    const catalogAllJson = (await catalogAllRes.json()) as { success: boolean; data: { items: Array<{ kode_inventaris: string }> } };
    assert.equal(catalogAllJson.success, true);
    assert.ok(catalogAllJson.data.items.length > 0, 'Expected serverless catalog to return seeded laptops');

    // 2b. Simulate /api/catalog?unit=SMA
    const catalogRes = await prevFetch(`${baseUrl}/api/index?__path=catalog&unit=SMA`);
    assert.equal(catalogRes.status, 200);
    const catalogJson = (await catalogRes.json()) as { success: boolean; data: { items: unknown[] } };
    assert.equal(catalogJson.success, true);
    assert.ok(Array.isArray(catalogJson.data.items));
    assert.ok(catalogJson.data.items.length > 0, 'Expected SMA laptops on serverless cold start');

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

test('pre-built api/index.mjs ESM bundle runs standalone without process.cwd()/data and serves bundled catalog + login JSON', async () => {
  const bundlePath = path.resolve(process.cwd(), 'api/index.mjs');
  assert.ok(fs.existsSync(bundlePath), 'Expected api/index.mjs to be built');
  const bundledCode = fs.readFileSync(bundlePath, 'utf8');
  assert.ok(bundledCode.length > 0);
  assert.equal(bundledCode.includes('node_modules/express'), false);
  assert.equal(bundledCode.includes('Dynamic require of '), false);

  const isolatedCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vercel-empty-cwd-'));
  const serverlessTmpDir = path.resolve(os.tmpdir(), 'albashiroh-db');
  const hadTmpDir = fs.existsSync(serverlessTmpDir);
  if (hadTmpDir) {
    fs.rmSync(serverlessTmpDir, { recursive: true, force: true });
  }
  const prevCwd = process.cwd();
  const prevVercel = process.env.VERCEL;
  const prevFetch = globalThis.fetch;

  try {
    // Run the actual pre-built api/index.mjs in a directory with NO ./data folder and mock offline GAS
    process.chdir(isolatedCwd);
    process.env.VERCEL = '1';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith('https://script.google.com/')) {
        return new Response(JSON.stringify({ success: false, message: 'Offline GAS test' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return prevFetch(input, init);
    }) as typeof fetch;

    const mod = (await import(`file://${bundlePath}`)) as {
      default: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
    };
    const srv = http.createServer((req, res) => {
      void mod.default(req, res);
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = srv.address();
      assert.ok(addr && typeof addr === 'object');
      const catalogRes = await prevFetch(`http://127.0.0.1:${addr.port}/api/index?__path=catalog&sort=kode`);
      assert.equal(catalogRes.status, 200);
      const catalogJson = (await catalogRes.json()) as { success: boolean; data: { items: unknown[] } };
      assert.equal(catalogJson.success, true);
      assert.ok(catalogJson.data.items.length >= 8, `Expected bundled laptops without cwd/data, got ${catalogJson.data.items.length}`);

      const authStatusRes = await prevFetch(`http://127.0.0.1:${addr.port}/api/index?__path=auth/status`);
      assert.equal(authStatusRes.status, 200);
      const authStatusJson = (await authStatusRes.json()) as {
        success: boolean;
        data: { needsBootstrap: boolean; worksheetCount: number };
      };
      assert.equal(authStatusJson.success, true);
      assert.equal(authStatusJson.data.needsBootstrap, false);
      assert.equal(authStatusJson.data.worksheetCount, 16);

      const loginRes = await prevFetch(`http://127.0.0.1:${addr.port}/api/index?__path=auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'admin', password: 'wrong' }),
      });
      assert.equal(loginRes.status, 401);
      const loginJson = (await loginRes.json()) as { success: boolean; message: string };
      assert.equal(loginJson.success, false);

      // Verify full Petugas/Admin login flow via ADMIN_PASSCODE on isolated serverless bundle
      const prevPasscode = process.env.ADMIN_PASSCODE;
      process.env.ADMIN_PASSCODE = 'verify-admin-9876';
      try {
        const gasPostHits: string[] = [];
        const baseFetch = globalThis.fetch;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (urlStr.startsWith('https://script.google.com/') && init?.method === 'POST') {
            gasPostHits.push(urlStr);
          }
          return baseFetch(input, init);
        }) as typeof fetch;

        const adminLoginRes = await prevFetch(`http://127.0.0.1:${addr.port}/api/index?__path=auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: 'admin', password: 'verify-admin-9876' }),
        });
        assert.equal(adminLoginRes.status, 200);
        const adminLoginJson = (await adminLoginRes.json()) as {
          success: boolean;
          data: { token: string; user: { username: string; role_code: string } };
        };
        assert.equal(adminLoginJson.success, true);
        assert.equal(adminLoginJson.data.user.username, 'admin');
        assert.equal(adminLoginJson.data.user.role_code, 'SUPER_ADMIN');
        assert.ok(adminLoginJson.data.token.startsWith('v1.'));
        // Login on serverless must remain fast and not block waiting on GAS push
        assert.equal(gasPostHits.length, 0);

        // Verify token works seamlessly on a simulated second Lambda instance (fresh import)
        const mod2 = (await import(`file://${bundlePath}?lambda=2`)) as {
          default: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
        };
        const srv2 = http.createServer((req, res) => {
          void mod2.default(req, res);
        });
        await new Promise<void>((resolve) => srv2.listen(0, '127.0.0.1', () => resolve()));
        try {
          const addr2 = srv2.address();
          assert.ok(addr2 && typeof addr2 === 'object');
          const authHeader = { Authorization: `Bearer ${adminLoginJson.data.token}` };

          const dashRes = await prevFetch(`http://127.0.0.1:${addr2.port}/api/index?__path=dashboard`, {
            headers: authHeader,
          });
          assert.equal(dashRes.status, 200);
          const dashJson = (await dashRes.json()) as { success: boolean };
          assert.equal(dashJson.success, true);

          const gasCfgRes = await prevFetch(`http://127.0.0.1:${addr2.port}/api/index?__path=database/gas-config`, {
            headers: authHeader,
          });
          assert.equal(gasCfgRes.status, 200);
          const gasCfgJson = (await gasCfgRes.json()) as {
            success: boolean;
            data: { webAppUrl: string; autoSync: boolean; scriptCode: string };
          };
          assert.equal(gasCfgJson.success, true);
          assert.equal(gasCfgJson.data.autoSync, true);
          assert.match(gasCfgJson.data.webAppUrl, /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/);
          assert.match(gasCfgJson.data.scriptCode, /AUTO_SYNC_ON_CHANGE:\s*true/);
        } finally {
          await new Promise<void>((resolve) => srv2.close(() => resolve()));
        }
      } finally {
        if (prevPasscode === undefined) {
          delete process.env.ADMIN_PASSCODE;
        } else {
          process.env.ADMIN_PASSCODE = prevPasscode;
        }
      }
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  } finally {
    process.chdir(prevCwd);
    globalThis.fetch = prevFetch;
    if (prevVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = prevVercel;
    }
    if (fs.existsSync(isolatedCwd)) {
      fs.rmSync(isolatedCwd, { recursive: true, force: true });
    }
    if (!hadTmpDir && fs.existsSync(serverlessTmpDir)) {
      fs.rmSync(serverlessTmpDir, { recursive: true, force: true });
    }
  }
});
