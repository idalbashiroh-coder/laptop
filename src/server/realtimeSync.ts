import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getDatabaseVersion, subscribeWorkbookChanges } from './spreadsheetDb.ts';

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

export function attachRealtimeWebSocket(httpServer: http.Server): () => void {
  const wss = new WebSocketServer({ noServer: true });

  const broadcast = (payload: unknown) => {
    const message = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  };

  wss.on('connection', (ws: AliveWebSocket) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const current = getDatabaseVersion();
    ws.send(
      JSON.stringify({
        type: 'sync:connected',
        version: current.version,
        updatedAt: current.updatedAt,
      })
    );
  });

  const unsubscribeDb = subscribeWorkbookChanges((event) => {
    broadcast({
      type: 'db:changed',
      version: event.version,
      updatedAt: event.updatedAt,
      source: event.source,
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const sock = client as AliveWebSocket;
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 25000);
  heartbeat.unref?.();

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = req.url ?? '';
    if (!reqUrl.startsWith('/ws/sync')) {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  return () => {
    clearInterval(heartbeat);
    unsubscribeDb();
    wss.close();
  };
}
