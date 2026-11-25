import { techsOf, unitStats } from './techs';
import type { Army, GameEvent, GameState, Nation, NationId, Province, ProvinceId } from './types';

export function getNation(state: GameState, id: NationId): Nation {
  const nation = state.nations[id];
  if (!nation) throw new Error(`Nación desconocida: ${id}`);
  return nation;
}

export function getProvince(state: GameState, id: ProvinceId): Province {
  const province = state.provinces[id];
  if (!province) throw new Error(`Provincia desconocida: ${id}`);
  return province;
}

export function armiesByProvince(state: GameState): Partial<Record<ProvinceId, Army[]>> {
  const result: Partial<Record<ProvinceId, Army[]>> = {};
  for (const army of Object.values(state.armies)) (result[army.province] ??= []).push(army);
  return result;
}

export function totalStrength(army: Army): number {
  return army.units.reduce((sum, unit) => sum + unit.strength, 0);
}

export function armyVisionKm(state: GameState, army: Army): number {
  const techs = techsOf(state, army.owner);
  return Math.max(...army.units.map((unit) => unitStats(techs, unit.type).visionKm));
}

/** Quita las unidades sin fuerza; si no queda ninguna elimina el ejército. Devuelve si sigue vivo. */
export function removeDeadUnits(state: GameState, army: Army, events: GameEvent[]): boolean {
  army.units = army.units.filter((unit) => unit.strength > 0);
  if (army.units.length > 0) return true;
  delete state.armies[army.id];
  events.push({
    type: 'armyDestroyed',
    tick: state.tick,
    armyId: army.id,
    nationId: army.owner,
    provinceId: army.province,
  });
  return false;
}

export function reduceSupply(
  state: GameState,
  army: Army,
  amount: number,
  events: GameEvent[],
): void {
  if (army.supply === 0) return;
  army.supply = Math.max(0, army.supply - amount);
  if (army.supply > 0) return;
  events.push({
    type: 'armyOutOfSupply',
    tick: state.tick,
    armyId: army.id,
    nationId: army.owner,
    provinceId: army.province,
  });
}
