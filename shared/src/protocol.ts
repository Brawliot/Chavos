import type { GameEvent, GameResult, NationId, Side } from './types';
import type { GameView } from './view';

/**
 * Tipos del protocolo entre el servidor y el cliente (HTTP y WebSocket). Solo tipos y constantes:
 * ninguna regla del juego.
 */

/** Velocidades del modo en tiempo real: días de juego por día real. */
export const SPEEDS = [1, 2, 4, 8, 12] as const;
export type Speed = (typeof SPEEDS)[number];

/** Configuración que elige quien crea la partida (POST /games). */
export type GameSettings =
  | { mode: 'realtime'; speed: Speed; days: number; seed?: number }
  | { mode: 'turns'; ticksPerTurn: number; turnSeconds: number; days: number; seed?: number };

/** Configuración guardada de una partida. */
export type GameModeConfig =
  | { mode: 'realtime'; speed: number; maxTick: number; seed: number }
  | { mode: 'turns'; ticksPerTurn: number; turnSeconds: number; maxTick: number; seed: number };

export type GameStatus = 'lobby' | 'running' | 'finished';

/** Nación del escenario, tal como se presenta en el lobby. */
export interface LobbyNation {
  id: NationId;
  name: string;
  side: Side;
  playable: boolean;
}

/** Partida en el lobby (GET /games) o una partida concreta (GET /games/:id). */
export interface GameSummary {
  gameId: string;
  scenario: string;
  status: GameStatus;
  tick: number;
  config: GameModeConfig;
  creator: string;
  nations: LobbyNation[];
  players: { name: string; nationId: NationId | null }[];
  freeNations: NationId[];
}

/** GET /games/:id: además, si quien pregunta la ha creado. */
export interface GameDetail extends GameSummary {
  youAreCreator: boolean;
}

export interface NewPlayer {
  playerId: string;
  token: string;
  name: string;
}

/** GET /players/me. */
export interface PlayerInfo {
  playerId: string;
  name: string;
  gameId: string | null;
  nationId: NationId | null;
}

/** GET /games/:id/state. */
export interface StateResponse {
  gameId: string;
  status: GameStatus;
  config: GameModeConfig;
  tick: number;
  nationId: NationId;
  view: GameView;
}

export interface ChatMessage {
  id: string;
  from: NationId;
  to: NationId | null;
  text: string;
  tick: number;
}

/** Mensajes que el servidor envía por el WebSocket de una partida. */
export type ServerMessage =
  | { type: 'state'; tick: number; view: GameView; events: GameEvent[] }
  | { type: 'status'; status: 'running' | 'finished'; result: GameResult | null }
  | { type: 'message'; message: ChatMessage };
