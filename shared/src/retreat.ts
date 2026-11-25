import { TERRAIN } from './data/rules';
import { hasEnemies } from './relations';
import type { Army, GameState, ProvinceId } from './types';
import { armiesByProvince, getProvince } from './world';

/**
 * Provincias a las que puede retirarse: propias, vecinas, transitables y sin enemigos
 * combatiendo. Ordenadas de la más cercana a la más lejana (empate: por id).
 */
export function retreatOptions(state: GameState, army: Army): ProvinceId[] {
  const byProvince = armiesByProvince(state);
  return [...getProvince(state, army.province).neighbors]
    .sort((a, b) => a.distanceKm - b.distanceKm || (a.id < b.id ? -1 : 1))
    .filter((n) => {
      const neighbor = getProvince(state, n.id);
      return (
        neighbor.owner === army.owner &&
        TERRAIN[neighbor.terrain].passable &&
        !hasEnemies(state, byProvince[n.id] ?? [], army.owner)
      );
    })
    .map((n) => n.id);
}

export function nearestRetreatProvince(state: GameState, army: Army): ProvinceId | null {
  return retreatOptions(state, army)[0] ?? null;
}

/**
 * El ejército se retira por `path`: pasa a columna, pierde el atrincheramiento y deja de
 * combatir. Al llegar al final de la ruta deja de estar en retirada.
 */
export function startRetreat(army: Army, path: ProvinceId[]): void {
  army.retreat = { ticks: 0 };
  army.path = path;
  army.progressKm = 0;
  army.formation = 'column';
  army.entrenchment = 0;
}
