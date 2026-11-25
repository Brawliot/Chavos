import { describe, expect, it } from 'vitest';
import { createRoster, playTick, type BotRoster } from './bots/match';
import { createGame } from './game';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import type { GameEvent, GameState } from './types';
import { viewFor } from './view';

/** Generador determinista para el test (mulberry32). */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Copia con las claves de todos los objetos (a cualquier profundidad) en orden aleatorio. */
function shuffleKeys(value: unknown, next: () => number): unknown {
  if (Array.isArray(value)) return value.map((item) => shuffleKeys(item, next));
  if (typeof value !== 'object' || value === null) return value;
  const keys = Object.keys(value);
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [keys[i], keys[j]] = [keys[j] as string, keys[i] as string];
  }
  const result: Record<string, unknown> = {};
  for (const key of keys) result[key] = shuffleKeys((value as Record<string, unknown>)[key], next);
  return result;
}

/** Serializa y reconstruye el estado con las claves desordenadas (como al pasar por jsonb). */
function reordered(state: GameState, seed: number): GameState {
  return shuffleKeys(JSON.parse(JSON.stringify(state)), random(seed)) as GameState;
}

const SEED = 9;
const DAYS = 30;

/** Partida completa con bots; en los ticks de `shuffleAt` se desordenan las claves del estado. */
function play(shuffleAt: number[]): { state: GameState; events: GameEvent[] } {
  let state = createGame(TEST_SCENARIO, SEED, { maxTick: DAYS * 24 });
  const roster: BotRoster = createRoster({
    azul: 'aggressive',
    rojo: 'defensive',
    verde: 'economic',
    negro: 'aggressive',
    gris: 'defensive',
  });
  const events: GameEvent[] = [];
  while (state.result === null) {
    if (shuffleAt.includes(state.tick)) state = reordered(state, state.tick + 1);
    events.push(...playTick(state, roster, [], SEED));
  }
  return { state, events };
}

describe('determinismo independiente del orden de las claves', () => {
  it('desordenar las claves del estado en varios momentos no cambia la partida', () => {
    const plain = play([]);
    const shuffled = play([0, 37, 240, 361, 500]);
    expect(plain.events.length).toBeGreaterThan(500);
    expect(shuffled.events).toEqual(plain.events);
    // toEqual compara el contenido sin mirar el orden de las claves.
    expect(shuffled.state).toEqual(plain.state);
    expect(shuffled.state.result).toEqual(plain.state.result);
  });

  it('viewFor no depende del orden de las claves', () => {
    const state = play([]).state;
    for (const nationId of Object.keys(state.nations)) {
      const view = viewFor(state, nationId);
      for (const seed of [1, 2]) {
        const other = viewFor(reordered(state, seed), nationId);
        expect(other).toEqual(view);
        // Los registros (naciones, provincias, ejércitos) van en orden de id.
        for (const key of ['nations', 'provinces', 'armies'] as const) {
          expect(Object.keys(other[key])).toEqual(Object.keys(view[key]).sort());
        }
      }
    }
  });
});
