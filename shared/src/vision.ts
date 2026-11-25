import { RULES } from './data/rules';
import { alliedSet } from './relations';
import type { GameState, NationId, ProvinceId } from './types';
import { armyVisionKm, getProvince } from './world';

/**
 * Lo que una nación ve ahora a simple vista. Comparte visión con sus aliados: ve sus provincias y
 * sus ejércitos, y además los vecinos dentro de su alcance de visión. Solo depende del conjunto
 * de la nación y sus aliados (`friends`), así que naciones con el mismo conjunto ven lo mismo.
 */
export function visibleProvinces(
  state: GameState,
  nationId: NationId,
  friends: Set<NationId> = alliedSet(state, nationId),
): Set<ProvinceId> {
  const visible = new Set<ProvinceId>();
  const reveal = (provinceId: ProvinceId, rangeKm: number): void => {
    visible.add(provinceId);
    for (const n of getProvince(state, provinceId).neighbors) {
      if (n.distanceKm <= rangeKm) visible.add(n.id);
    }
  };
  for (const province of Object.values(state.provinces)) {
    if (province.owner !== null && friends.has(province.owner)) {
      reveal(province.id, RULES.provinceVisionKm);
    }
  }
  for (const army of Object.values(state.armies)) {
    if (friends.has(army.owner)) reveal(army.province, armyVisionKm(state, army));
  }
  return visible;
}
