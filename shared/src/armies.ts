import { unitStats } from './techs';
import type { Army, ArmyId, GameState, NationId, ProvinceId, TechId, UnitType } from './types';
import { totalStrength } from './world';

/** Id nuevo y libre para un ejército creado durante la partida (army-N). */
export function newArmyId(state: GameState): ArmyId {
  let id: ArmyId;
  do id = `army-${state.nextId++}`;
  while (Object.hasOwn(state.armies, id));
  return id;
}

/**
 * Une las unidades de `other` a `target`. La moral y el suministro pasan a ser la media
 * ponderada por fuerza; formación, postura y atrincheramiento son los de `target`.
 * No elimina `other` del estado.
 */
export function mergeInto(target: Army, other: Army): void {
  const targetStrength = totalStrength(target);
  const otherStrength = totalStrength(other);
  const total = targetStrength + otherStrength;
  if (total > 0) {
    target.morale = (target.morale * targetStrength + other.morale * otherStrength) / total;
    target.supply = (target.supply * targetStrength + other.supply * otherStrength) / total;
  }
  target.units.push(...other.units);
}

/** Saca las unidades de esas posiciones a un ejército nuevo con la misma moral, suministro, etc. */
export function splitUnits(state: GameState, army: Army, unitIndexes: number[]): Army {
  const selected = new Set(unitIndexes);
  const split: Army = {
    ...army,
    id: newArmyId(state),
    path: [],
    progressKm: 0,
    units: army.units.filter((_, index) => selected.has(index)),
  };
  army.units = army.units.filter((_, index) => !selected.has(index));
  state.armies[split.id] = split;
  return split;
}

export function createArmy(
  id: ArmyId,
  owner: NationId,
  province: ProvinceId,
  units: UnitType[],
  /** Tecnologías de la nación: las unidades nacen con su hp efectivo. */
  techs: readonly TechId[] = [],
): Army {
  return {
    id,
    owner,
    province,
    path: [],
    progressKm: 0,
    units: units.map((type) => ({ type, strength: unitStats(techs, type).hp })),
    formation: 'line',
    posture: 'hold',
    morale: 100,
    supply: 100,
    entrenchment: 0,
    retreat: null,
  };
}
