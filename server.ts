import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './src/server/apiRoutes.ts';
import { attachRealtimeWebSocket } from './src/server/realtimeSync.ts';
import { setupDatabaseSync, startGasAutoPullWatcher, startSpreadsheetWatcher } from './src/server/spreadsheetDb.ts';

dotenv.config();

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  // Initialize 16-worksheet spreadsheet database structure safely on boot
  setupDatabaseSync();
  startSpreadsheetWatcher();
  startGasAutoPullWatcher();

  const app = express();
  app.use(express.json({ limit: '4mb' }));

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

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  attachRealtimeWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server Katalog Laptop Albashiroh berjalan di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});
