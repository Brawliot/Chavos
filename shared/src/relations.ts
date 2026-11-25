import { TERRAIN } from './data/rules';
import type { Army, GameState, NationId, PairKey, Province, Relation } from './types';

/**
 * Única fuente de verdad sobre si dos naciones son enemigas o amigas. Todo el código que decide
 * combate, conquista, paso, suministro, visión o defensa usa estas funciones.
 */

export function pairKey(a: NationId, b: NationId): PairKey {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Relación entre dos naciones. Una nación consigo misma cuenta como aliada. */
export function relation(state: GameState, a: NationId, b: NationId): Relation {
  if (a === b) return 'alliance';
  return state.diplomacy.relations[pairKey(a, b)] ?? 'peace';
}

export function atWar(state: GameState, a: NationId, b: NationId): boolean {
  return relation(state, a, b) === 'war';
}

/** Aliadas o la misma nación. */
export function isAllied(state: GameState, a: NationId, b: NationId): boolean {
  return relation(state, a, b) === 'alliance';
}

export function hasArmistice(state: GameState, a: NationId, b: NationId): boolean {
  return state.diplomacy.armistices[pairKey(a, b)] !== undefined;
}

export function setRelation(state: GameState, a: NationId, b: NationId, value: Relation): void {
  if (a !== b) state.diplomacy.relations[pairKey(a, b)] = value;
}

/** La nación y sus aliadas vivas (las eliminadas no cuentan), ordenadas por id. */
/**
 * Conjunto de la nación y sus aliados (también eliminados), para consultas repetidas en bucles
 * sobre provincias o ejércitos sin recalcular la relación cada vez.
 */
export function alliedSet(state: GameState, nationId: NationId): Set<NationId> {
  return new Set(Object.keys(state.nations).filter((id) => isAllied(state, nationId, id)));
}

export function alliesOf(state: GameState, nationId: NationId): NationId[] {
  return Object.values(state.nations)
    .filter(
      (other) =>
        (other.id === nationId || other.eliminatedAt === null) &&
        isAllied(state, nationId, other.id),
    )
    .map((other) => other.id)
    .sort();
}

/**
 * Si un ejército de `nationId` puede estar en la provincia: sin dueño (se puede ocupar), propia,
 * aliada o de una nación en guerra. No en la de una nación en paz (sin derecho de paso).
 */
export function canEnter(state: GameState, nationId: NationId, province: Province): boolean {
  if (!TERRAIN[province.terrain].passable) return false;
  return province.owner === null || relation(state, nationId, province.owner) !== 'peace';
}

/**
 * Coalición de una nación: ella y las naciones vivas unidas a ella por una cadena de alianzas.
 * `without`: nación que no cuenta como eslabón (para ver qué queda unido si se separa).
 */
export function coalitionOf(
  state: GameState,
  nationId: NationId,
  without: NationId | null = null,
): Set<NationId> {
  const alive = Object.values(state.nations)
    .filter((n) => n.eliminatedAt === null && n.id !== without)
    .map((n) => n.id);
  const group = new Set<NationId>([nationId]);
  const queue = [nationId];
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const other of alive) {
      if (group.has(other) || !isAllied(state, current, other)) continue;
      group.add(other);
      queue.push(other);
    }
  }
  return group;
}

/** Enemigas: en guerra o en armisticio (que termina en guerra si no firman la paz). */
export function hostile(state: GameState, a: NationId, b: NationId): boolean {
  return atWar(state, a, b) || hasArmistice(state, a, b);
}

/** Hay algún ejército en guerra con `nationId` que combate (los que se retiran no cuentan). */
export function hasEnemies(state: GameState, armies: Army[], nationId: NationId): boolean {
  return armies.some((army) => army.retreat === null && atWar(state, army.owner, nationId));
}

/** Naciones de la lista que están en guerra con alguna otra de la lista. */
export function belligerents(state: GameState, nations: NationId[]): NationId[] {
  return nations.filter((a) => nations.some((b) => atWar(state, a, b)));
}
