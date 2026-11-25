import {
  createRoster,
  TEST_SCENARIO,
  type BotRoster,
  type GameState,
  type NationId,
  type Personality,
  type Scenario,
} from '@juego/shared';
import { z } from 'zod';
import type { Client, Pool } from './db';

/** Escenarios que se pueden jugar, por nombre. */
export const SCENARIOS: Record<string, Scenario> = { test: TEST_SCENARIO };

const MAX_DAYS = 365;

/** Configuración que elige quien crea la partida. */
export const GameSettings = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('realtime'),
    /** Días de juego por día real. */
    speed: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(12)]),
    days: z.number().int().min(1).max(MAX_DAYS),
    seed: z
      .number()
      .int()
      .min(0)
      .max(2 ** 31)
      .optional(),
  }),
  z.object({
    mode: z.literal('turns'),
    ticksPerTurn: z
      .number()
      .int()
      .min(1)
      .max(24 * 7),
    /** Plazo de cada turno: si vence, el turno avanza aunque no hayan confirmado todos. */
    turnSeconds: z
      .number()
      .int()
      .min(1)
      .max(7 * 24 * 3600),
    days: z.number().int().min(1).max(MAX_DAYS),
    seed: z
      .number()
      .int()
      .min(0)
      .max(2 ** 31)
      .optional(),
  }),
]);
export type GameSettings = z.infer<typeof GameSettings>;

/** Lo que se guarda en games.config. */
export type GameConfig =
  | { mode: 'realtime'; speed: number; maxTick: number; seed: number }
  | { mode: 'turns'; ticksPerTurn: number; turnSeconds: number; maxTick: number; seed: number };

export type GameStatus = 'lobby' | 'running' | 'finished';

export interface GameRow {
  id: string;
  scenario: string;
  config: GameConfig;
  state: GameState;
  bots: BotRoster;
  tick: number;
  last_advance_at: Date | null;
  turn_deadline: Date | null;
  status: GameStatus;
  creator_id: string;
}

export interface PlayerRow {
  id: string;
  token: string;
  name: string;
  game_id: string | null;
  nation_id: string | null;
  ready: boolean;
}

export function toConfig(settings: GameSettings, seed: number): GameConfig {
  const maxTick = settings.days * 24;
  return settings.mode === 'realtime'
    ? { mode: 'realtime', speed: settings.speed, maxTick, seed }
    : {
        mode: 'turns',
        ticksPerTurn: settings.ticksPerTurn,
        turnSeconds: settings.turnSeconds,
        maxTick,
        seed,
      };
}

/** Milisegundos reales por tick en tiempo real: 1 día de juego (24 ticks) por día real ÷ velocidad. */
export function msPerTick(speed: number): number {
  return (24 * 3600 * 1000) / (speed * 24);
}

export async function getGame(
  db: Pool | Client,
  id: string,
  lock = false,
): Promise<GameRow | null> {
  const { rows } = await db.query<GameRow>(
    `SELECT * FROM games WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

export async function playersOf(db: Pool | Client, gameId: string): Promise<PlayerRow[]> {
  const { rows } = await db.query<PlayerRow>(
    'SELECT * FROM players WHERE game_id = $1 ORDER BY created_at, id',
    [gameId],
  );
  return rows;
}

/** Naciones jugables del escenario que no tienen jugador. */
export function freeNations(scenario: Scenario, players: PlayerRow[]): NationId[] {
  const taken = new Set(players.map((p) => p.nation_id));
  return scenario.nations.filter((n) => n.playable !== false && !taken.has(n.id)).map((n) => n.id);
}

const PERSONALITIES: Personality[] = ['aggressive', 'defensive', 'economic'];

/**
 * Bots al empezar: las naciones jugables sin jugador y todas las no jugables. La personalidad sale
 * de la semilla y de la nación (determinista).
 */
export function botsFor(scenario: Scenario, players: PlayerRow[], seed: number): BotRoster {
  const human = new Set(players.map((p) => p.nation_id));
  const bots: Record<NationId, Personality> = {};
  scenario.nations.forEach((nation, index) => {
    if (human.has(nation.id) && nation.playable !== false) return;
    bots[nation.id] = PERSONALITIES[(seed + index) % PERSONALITIES.length] ?? 'defensive';
  });
  return createRoster(bots);
}
