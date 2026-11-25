import { canEnter } from './relations';
import type { GameState, NationId, Province, ProvinceId } from './types';
import { getProvince } from './world';

/**
 * Camino más corto (Dijkstra sobre los km entre vecinos) desde `from` hasta la primera provincia
 * que cumple `isGoal`, pasando solo por provincias que cumplen `canPass` (la meta también).
 * Devuelve las provincias a recorrer sin incluir el origen, o null si no hay camino.
 */
export function shortestPath(
  state: GameState,
  from: ProvinceId,
  isGoal: (province: Province) => boolean,
  canPass: (province: Province) => boolean,
): ProvinceId[] | null {
  if (!state.provinces[from]) return null;
  const dist = new Map<ProvinceId, number>([[from, 0]]);
  const prev = new Map<ProvinceId, ProvinceId>();
  const done = new Set<ProvinceId>();
  const open: ProvinceId[] = [from];

  while (open.length > 0) {
    const current = open.reduce((best, id) =>
      (dist.get(id) ?? Infinity) < (dist.get(best) ?? Infinity) ? id : best,
    );
    if (current !== from && isGoal(getProvince(state, current))) {
      const path: ProvinceId[] = [];
      for (
        let id: ProvinceId | undefined = current;
        id !== undefined && id !== from;
        id = prev.get(id)
      ) {
        path.unshift(id);
      }
      return path;
    }
    open.splice(open.indexOf(current), 1);
    done.add(current);
    const currentDist = dist.get(current) ?? Infinity;

    for (const neighbor of getProvince(state, current).neighbors) {
      if (done.has(neighbor.id) || !canPass(getProvince(state, neighbor.id))) continue;
      const known = dist.get(neighbor.id);
      const candidate = currentDist + neighbor.distanceKm;
      if (known !== undefined && candidate >= known) continue;
      if (known === undefined) open.push(neighbor.id);
      dist.set(neighbor.id, candidate);
      prev.set(neighbor.id, current);
    }
  }
  return null;
}

/**
 * Ruta más corta para un ejército de `nationId`: solo por provincias en las que puede entrar
 * (transitables y sin pertenecer a una nación en paz con la suya). Null si no hay camino.
 */
export function findRoute(
  state: GameState,
  from: ProvinceId,
  to: ProvinceId,
  nationId: NationId,
): ProvinceId[] | null {
  if (from === to) return [];
  return shortestPath(
    state,
    from,
    (province) => province.id === to,
    (province) => canEnter(state, nationId, province),
  );
}
