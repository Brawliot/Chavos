import { describe, expect, it } from 'vitest';
import { coalitions } from '../endgame';
import { atWar } from '../relations';
import { TEST_SCENARIO } from '../scenarios/test-scenario';
import type { GameEvent, GameState, NationId, Order } from '../types';
import { viewFor } from '../view';
import { decide } from './bot';
import { playMatch, type MatchSetup } from './match';
import { PERSONALITIES } from './params';

const MIXED: MatchSetup['bots'] = {
  azul: 'aggressive',
  rojo: 'defensive',
  verde: 'economic',
  negro: 'aggressive',
  gris: 'defensive',
};

function play(setup: MatchSetup) {
  const rejected: GameEvent[] = [];
  const orders: { nationId: NationId; tick: number; order: Order }[] = [];
  const states: GameState[] = [];
  const state = playMatch(setup, {
    onOrders: (nationId, list, current) => {
      for (const order of list) orders.push({ nationId, tick: current.tick, order });
      if (current.tick === 240 && nationId === 'azul') states.push(structuredClone(current));
    },
    onStep: (_state, events) => {
      rejected.push(...events.filter((e) => e.type === 'orderRejected'));
    },
  });
  return { state, rejected, orders, midGame: states[0] };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

describe('bots', () => {
  const setups: MatchSetup[] = [
    { scenario: TEST_SCENARIO, seed: 1, days: 60, bots: MIXED },
    {
      scenario: TEST_SCENARIO,
      seed: 5,
      days: 60,
      bots: {
        azul: 'economic',
        rojo: 'aggressive',
        verde: 'defensive',
        negro: 'economic',
        gris: 'aggressive',
      },
    },
  ];

  it.each(setups)(
    'solo envían órdenes válidas durante una partida entera (semilla $seed)',
    (setup) => {
      const { state, rejected, orders } = play(setup);
      expect(state.result).not.toBeNull();
      expect(orders.length).toBeGreaterThan(100);
      // Usan todo tipo de órdenes, no solo las triviales.
      const types = new Set(orders.map(({ order }) => order.type));
      for (const type of [
        'move',
        'queueAction',
        'setFormation',
        'proposeTreaty',
        'respondTreaty',
      ]) {
        expect(types).toContain(type);
      }
      expect(rejected).toEqual([]);
    },
  );

  it.each([1, 2, 3, 4])(
    'invariante: ninguna coalición contiene dos naciones en guerra (semilla %i)',
    (seed) => {
      const broken: string[] = [];
      playMatch(
        { scenario: TEST_SCENARIO, seed, days: 60, bots: MIXED },
        {
          onStep: (state) => {
            for (const group of coalitions(state)) {
              for (const a of group) {
                for (const b of group) {
                  if (a < b && atWar(state, a, b)) broken.push(`${state.tick}: ${a}-${b}`);
                }
              }
            }
          },
        },
      );
      expect(broken).toEqual([]);
    },
  );

  it('una partida completa es determinista', () => {
    const a = play(setups[0] as MatchSetup);
    const b = play(setups[0] as MatchSetup);
    expect(JSON.stringify(b.state)).toBe(JSON.stringify(a.state));
    expect(b.orders).toEqual(a.orders);
  });

  it('decide solo con su vista: no la modifica y no depende de nada que no esté en ella', () => {
    const { midGame } = play({ ...(setups[0] as MatchSetup), days: 11 });
    expect(midGame).toBeDefined();
    const state = midGame as GameState;
    const params = PERSONALITIES.aggressive;
    const view = deepFreeze(viewFor(state, 'azul'));
    // Con la vista congelada no puede modificarla (lanzaría una excepción en modo estricto).
    const orders = decide(view, params, 1);
    expect(orders.length).toBeGreaterThan(0);

    // Lo que azul no ve cambia, su vista no; sus órdenes tampoco.
    const hidden = structuredClone(state);
    hidden.rng = 12345;
    for (const nation of Object.values(hidden.nations)) {
      if (nation.id === 'azul') continue;
      nation.resources = { money: 1e6, food: 1e6, oil: 1e6, steel: 1e6, manpower: 1e6 };
      nation.techs = ['improvedArmor', 'mediumTank'];
      nation.queues = { research: [], intel: [], provinces: {} };
    }
    for (const province of Object.values(hidden.provinces)) {
      if (province.combat) {
        for (const id of Object.keys(province.combat.fortune)) province.combat.fortune[id] = 1;
      }
    }
    expect(viewFor(hidden, 'azul')).toEqual(viewFor(state, 'azul'));
    expect(decide(viewFor(hidden, 'azul'), params, 1)).toEqual(orders);
  });
});
