import { eventsFor, viewFor, type GameEvent, type GameState, type NationId } from '@juego/shared';

/** Lo que el hub necesita de un socket (el WebSocket de ws lo cumple). */
export interface Socket {
  send(data: string): void;
  readyState: number;
}

const OPEN = 1;

interface Connection {
  playerId: string;
  nationId: NationId;
  socket: Socket;
}

/** Mensajes que el servidor envía por WebSocket. */
export type ServerMessage =
  | { type: 'state'; tick: number; view: ReturnType<typeof viewFor>; events: GameEvent[] }
  | { type: 'status'; status: 'running' | 'finished'; result: GameState['result'] }
  | {
      type: 'message';
      message: { id: string; from: NationId; to: NationId | null; text: string; tick: number };
    };

/**
 * Conexiones abiertas por partida. Cada jugador recibe solo su viewFor y sus eventos filtrados
 * con eventsFor: nunca el estado completo ni eventos sin filtrar.
 */
export function createHub() {
  const games = new Map<string, Set<Connection>>();

  function send(connection: Connection, message: ServerMessage): void {
    if (connection.socket.readyState === OPEN) connection.socket.send(JSON.stringify(message));
  }

  return {
    add(gameId: string, connection: Connection): () => void {
      const set = games.get(gameId) ?? new Set();
      set.add(connection);
      games.set(gameId, set);
      return () => {
        set.delete(connection);
        if (set.size === 0) games.delete(gameId);
      };
    },

    sendState(gameId: string, state: GameState, events: GameEvent[], only?: Connection): void {
      for (const connection of only ? [only] : (games.get(gameId) ?? [])) {
        send(connection, {
          type: 'state',
          tick: state.tick,
          view: viewFor(state, connection.nationId),
          events: eventsFor(state, connection.nationId, events),
        });
      }
    },

    sendStatus(gameId: string, status: 'running' | 'finished', result: GameState['result']): void {
      for (const connection of games.get(gameId) ?? []) {
        send(connection, { type: 'status', status, result });
      }
    },

    /** Un mensaje de chat: a todos si `to` es null; si no, al destinatario y al remitente. */
    sendChat(
      gameId: string,
      message: Extract<ServerMessage, { type: 'message' }>['message'],
    ): void {
      for (const connection of games.get(gameId) ?? []) {
        const allowed =
          message.to === null ||
          connection.nationId === message.to ||
          connection.nationId === message.from;
        if (allowed) send(connection, { type: 'message', message });
      }
    },
  };
}

export type Hub = ReturnType<typeof createHub>;
