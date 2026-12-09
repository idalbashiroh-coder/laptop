import { useEffect, useRef } from 'react';
import { shouldSyncDatabaseVersion } from '../shared/businessRules.ts';
import type { ApiResponse } from '../shared/types.ts';

type SyncListener = () => void;

interface SyncMessage {
  type: 'sync:connected' | 'db:changed';
  version?: string;
  updatedAt?: string;
}

const listeners = new Set<SyncListener>();
let socket: WebSocket | null = null;
let knownVersion: string | null = null;
let reconnectTimer: number | null = null;
let fallbackPollTimer: number | null = null;
let reconnectDelayMs = 1000;
let notifyTimer: number | null = null;
let visibilityBound = false;
let lastHttpCheckAt = 0;

function ensureFallbackPoll() {
  if (typeof window === 'undefined' || fallbackPollTimer !== null) return;
  fallbackPollTimer = window.setInterval(() => {
    if (listeners.size === 0) return;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      void checkVersionOverHttp();
    }
  }, 5000);
}

function dispatchListeners() {
  if (notifyTimer !== null) {
    window.clearTimeout(notifyTimer);
  }
  notifyTimer = window.setTimeout(() => {
    notifyTimer = null;
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber error so other views keep syncing
      }
    }
  }, 60);
}

async function checkVersionOverHttp() {
  if (listeners.size === 0) return;
  const now = Date.now();
  if (now - lastHttpCheckAt < 2500) return;
  lastHttpCheckAt = now;
  try {
    const res = await fetch('/api/sync/version');
    if (!res.ok) return;
    const raw = await res.text();
    const json = raw ? (JSON.parse(raw) as ApiResponse<{ version: string; updatedAt: string }>) : null;
    const incoming = json?.data?.version;
    if (shouldSyncDatabaseVersion(knownVersion, incoming)) {
      knownVersion = incoming ?? null;
      dispatchListeners();
    } else if (!knownVersion && incoming) {
      knownVersion = incoming;
    }
  } catch {
    // Ignore transient network errors
  }
}

function scheduleReconnect() {
  if (listeners.size === 0 || reconnectTimer !== null) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 10000);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    ensureConnected();
  }, delay);
}

function ensureConnected() {
  if (typeof window === 'undefined' || listeners.size === 0) return;
  ensureFallbackPoll();

  if (!visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void checkVersionOverHttp();
        if (!socket || socket.readyState === WebSocket.CLOSED) {
          ensureConnected();
        }
      }
    });
  }

  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/sync`;

  try {
    const ws = new WebSocket(wsUrl);
    socket = ws;

    ws.onopen = () => {
      reconnectDelayMs = 1000;
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as SyncMessage;
        if (msg.type === 'sync:connected') {
          if (shouldSyncDatabaseVersion(knownVersion, msg.version)) {
            knownVersion = msg.version ?? null;
            dispatchListeners();
          } else if (msg.version) {
            knownVersion = msg.version;
          }
          return;
        }
        if (msg.type === 'db:changed') {
          if (msg.version) {
            knownVersion = msg.version;
          }
          dispatchListeners();
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      if (socket === ws) {
        socket = null;
      }
      void checkVersionOverHttp();
      scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  } catch {
    void checkVersionOverHttp();
    scheduleReconnect();
  }
}

export function subscribeDatabaseSync(listener: SyncListener): () => void {
  listeners.add(listener);
  ensureConnected();

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (fallbackPollTimer !== null) {
        window.clearInterval(fallbackPollTimer);
        fallbackPollTimer = null;
      }
      if (socket) {
        socket.close();
        socket = null;
      }
    }
  };
}

/**
 * Automatically invokes `onSync` whenever the spreadsheet database changes
 * (either from app actions in any tab/session or external edits to the spreadsheet file).
 */
export function useRealtimeSync(onSync: () => void | Promise<void>, enabled = true): void {
  const callbackRef = useRef(onSync);
  callbackRef.current = onSync;

  useEffect(() => {
    if (!enabled) return;
    return subscribeDatabaseSync(() => {
      void callbackRef.current();
    });
  }, [enabled]);
}
