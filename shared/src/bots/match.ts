import { SCORING } from '../data/scoring';
import { createGame } from '../game';
import { applyOrders, runTick } from '../simulate';
import type { GameEvent, GameState, NationId, NationOrder, Order, Scenario } from '../types';
import { viewFor } from '../view';
import { decide, thinksAt } from './bot';
import { createMemory, type BotMemory } from './memory';
import { PERSONALITIES, type BotParams, type Personality } from './params';

export interface MatchSetup {
  scenario: Scenario;
  /** Semilla de la partida (y de las decisiones de los bots). */
  seed: number;
  days: number;
  /** Personalidad de cada nación con bot (las que no aparecen no dan órdenes). */
  bots: Partial<Record<NationId, Personality>>;
  /** Cambios de parámetros sobre los de la personalidad, para todas las naciones. */
  overrides?: Partial<BotParams>;
}

export interface MatchObserver {
  /** Tras decidir una nación, con sus órdenes (antes de aplicarlas). */
  onOrders?(nationId: NationId, orders: Order[], state: GameState): void;
  /** Tras cada tick, con el estado y los eventos del tick. */
  onStep?(state: GameState, events: GameEvent[]): void;
}

/** Bots de una partida: personalidad y memoria de cada nación que lleva un bot. */
export type BotRoster = Partial<Record<NationId, { personality: Personality; memory: BotMemory }>>;

export function createRoster(bots: Partial<Record<NationId, Personality>>): BotRoster {
  const roster: BotRoster = {};
  for (const [id, personality] of Object.entries(bots)) {
    if (personality) roster[id] = { personality, memory: createMemory() };
  }
  return roster;
}

/**
 * Juega un tick sobre `state` (que se modifica): primero se aplican `orders` (las de los
 * jugadores, en el orden en que llegaron), después decide cada bot al que le toque pensar en
 * este tick, con su viewFor, y sus órdenes se aplican antes de que decida el siguiente (como
 * llegarían al servidor una detrás de otra). Por último avanza el tick. Devuelve los eventos.
 * La memoria de los bots del `roster` se actualiza.
 */
export function playTick(
  state: GameState,
  roster: BotRoster,
  orders: NationOrder[],
  seed: number,
  observer: Pick<MatchObserver, 'onOrders'> = {},
  overrides: Partial<BotParams> = {},
): GameEvent[] {
  const events: GameEvent[] = [];
  if (state.result !== null) return events;
  let pending = orders;
  // En orden de id: el turno de pensar de cada bot no depende del orden de las claves del estado.
  for (const [index, id] of Object.keys(state.nations).sort().entries()) {
    const seat = roster[id];
    if (!seat || state.nations[id]?.eliminatedAt !== null) continue;
    const params = { ...PERSONALITIES[seat.personality], ...overrides };
    if (!thinksAt(state.tick, index, params)) continue;
    applyOrders(state, pending, events);
    const decided = decide(viewFor(state, id), params, seed, seat.memory);
    observer.onOrders?.(id, decided, state);
    pending = decided.map((order) => ({ nationId: id, order }));
  }
  applyOrders(state, pending, events);
  if (state.result === null) runTick(state, events);
  return events;
}

/**
 * Juega una partida completa con bots hasta el final (por tiempo o victoria anticipada), tick a
 * tick con playTick. Cada bot recibe solo `viewFor` de su nación (una copia: nunca el estado).
 */
export function playMatch(setup: MatchSetup, observer: MatchObserver = {}): GameState {
  const state = createGame(setup.scenario, setup.seed, {
    maxTick: setup.days * SCORING.ticksPerDay,
  });
  const roster = createRoster(setup.bots);
  while (state.result === null) {
    const events = playTick(state, roster, [], setup.seed, observer, setup.overrides);
    observer.onStep?.(state, events);
  }
  return state;
}
