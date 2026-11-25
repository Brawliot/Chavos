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
  /** Tras cada avance de la partida, con su estado y sus eventos. */
  onStep?(state: GameState, events: GameEvent[]): void;
}

/**
 * Aplica las órdenes y avanza `ticks` ticks, como simulate pero sobre el propio estado de la
 * partida (sin copiarlo: aquí nadie más lo usa, y la copia era la mitad del coste).
 */
function advance(
  state: GameState,
  orders: NationOrder[],
  ticks: number,
  observer: MatchObserver,
): void {
  const events: GameEvent[] = [];
  if (state.result === null) applyOrders(state, orders, events);
  for (let i = 0; i < ticks && state.result === null; i++) runTick(state, events);
  observer.onStep?.(state, events);
}

/**
 * Juega una partida completa con bots hasta el final (por tiempo o victoria anticipada).
 *
 * Cada bot recibe solo `viewFor` de su nación (una copia: nunca el estado). Las órdenes de cada nación se aplican antes de
 * que decida la siguiente, como llegarían al servidor una detrás de otra: así cada bot ve el
 * estado real en el momento en que decide.
 */
export function playMatch(setup: MatchSetup, observer: MatchObserver = {}): GameState {
  const state = createGame(setup.scenario, setup.seed, {
    maxTick: setup.days * SCORING.ticksPerDay,
  });
  const nations = setup.scenario.nations.map((n) => n.id);
  const params = new Map<NationId, BotParams>();
  const memories = new Map<NationId, BotMemory>();
  for (const id of nations) {
    const personality = setup.bots[id];
    if (personality) params.set(id, { ...PERSONALITIES[personality], ...setup.overrides });
  }

  while (state.result === null) {
    let pending: NationOrder[] = [];
    for (const [index, id] of nations.entries()) {
      const botParams = params.get(id);
      if (!botParams || state.nations[id]?.eliminatedAt !== null) continue;
      if (!thinksAt(state.tick, index, botParams)) continue;
      if (pending.length > 0) advance(state, pending, 0, observer);
      const memory = memories.get(id) ?? createMemory();
      memories.set(id, memory);
      const orders = decide(viewFor(state, id), botParams, setup.seed, memory);
      observer.onOrders?.(id, orders, state);
      pending = orders.map((order) => ({ nationId: id, order }));
    }
    advance(state, pending, 1, observer);
  }
  return state;
}
