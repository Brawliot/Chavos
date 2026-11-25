import { RESOURCES } from '../data/rules';
import { earn, emptyEconomy, provinceProduction } from '../economy';
import type { GameState } from '../types';
import { getNation } from '../world';

/**
 * 1. Empieza el balance del tick y cada provincia suma su producción a su dueño.
 * Los edificios que necesitan un recurso que la nación tiene a 0 no producen.
 */
export function produce(state: GameState): void {
  for (const nation of Object.values(state.nations)) nation.economy = emptyEconomy();
  for (const province of Object.values(state.provinces)) {
    if (province.owner === null) continue;
    const owner = getNation(state, province.owner);
    const production = provinceProduction(province, owner);
    for (const resource of RESOURCES) {
      if (production[resource] !== 0) earn(owner, resource, production[resource]);
    }
  }
}
