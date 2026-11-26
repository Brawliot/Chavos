import type { ServerMessage } from '@juego/shared';
import { API_BASE } from './api';
import type { Connection } from './state';

/** Espera antes del intento `attempt` (0, 1, 2...): crece al doble hasta `maxMs`. */
export function reconnectDelay(attempt: number, baseMs = 1000, maxMs = 30_000): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
}

/** URL del WebSocket de una partida, con el token (el navegador no deja poner cabeceras). */
export function socketUrl(
  base: string,
  gameId: string,
  token: string,
  location: { protocol: string; host: string },
): string {
  const path = `/games/${gameId}/ws?token=${encodeURIComponent(token)}`;
  if (/^https?:\/\//.test(base)) return base.replace(/^http/, 'ws') + path;
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}${base}${path}`;
}

export interface SocketHandlers {
  onMessage(message: ServerMessage): void;
  onConnection(connection: Connection): void;
  /** Tras volver a conectar (no la primera vez): hay que pedir de nuevo el estado completo. */
  onReconnect(): void;
}

/**
 * Conexión al WebSocket de una partida que se reconecta sola, esperando cada vez más (hasta 30 s)
 * mientras no se cierre con `close()`.
 */
export function connectGame(
  gameId: string,
  token: string,
  handlers: SocketHandlers,
): { close(): void } {
  const url = socketUrl(API_BASE, gameId, token, window.location);
  let socket: WebSocket | null = null;
  let attempt = 0;
  let connectedBefore = false;
  let timer: number | null = null;
  let closed = false;

  const open = () => {
    handlers.onConnection('connecting');
    socket = new WebSocket(url);
    socket.addEventListener('open', () => {
      attempt = 0;
      handlers.onConnection('online');
      if (connectedBefore) handlers.onReconnect();
      connectedBefore = true;
    });
    socket.addEventListener('message', (event) => {
      try {
        handlers.onMessage(JSON.parse(String(event.data)) as ServerMessage);
      } catch {
        // Un mensaje que no se entiende se ignora.
      }
    });
    socket.addEventListener('close', () => {
      socket = null;
      if (closed) return;
      handlers.onConnection('offline');
      timer = window.setTimeout(open, reconnectDelay(attempt++));
    });
  };
  open();

  return {
    close() {
      closed = true;
      if (timer !== null) window.clearTimeout(timer);
      socket?.close();
      handlers.onConnection('offline');
    },
  };
}
