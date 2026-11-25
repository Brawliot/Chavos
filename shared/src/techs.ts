import { buildingLevel } from './data/buildings';
import { RESOURCES } from './data/rules';
import { TECHS, type TechEffect } from './data/techs';
import { UNIT_TYPES, type UnitTypeDef } from './data/units';
import type {
  BuildingType,
  GameState,
  NationId,
  Resource,
  Resources,
  TechId,
  UnitType,
} from './types';

/**
 * Stats, costes y producción efectivos de una nación: los datos base más los efectos de sus
 * tecnologías. Es el único sitio que lee los stats y costes base; el resto del código usa estas
 * funciones.
 *
 * Los stats de unidad se cachean por conjunto de tecnologías: solo cambian al completar una
 * investigación, y calcularlos en cada uso (mantenimiento y desgaste los piden por unidad y
 * tick) hacía 2,4 veces más lento un combate grande con todas las tecnologías. La caché es una
 * memoización de una función pura de datos constantes: no forma parte del estado ni afecta al
 * determinismo. Sin tecnologías se devuelve el dato base sin copiarlo.
 */

const statsCache = new Map<string, Map<UnitType, UnitTypeDef>>();

/** Solo para tests que modifican TECHS temporalmente: en la partida los datos no cambian. */
export function clearTechCache(): void {
  statsCache.clear();
}

/** Tecnologías completadas de una nación (vacío si no existe). */
export function techsOf(state: GameState, nationId: NationId): readonly TechId[] {
  return state.nations[nationId]?.techs ?? [];
}

function effectsOf(techs: readonly TechId[]): TechEffect[] {
  return techs.flatMap((tech) => TECHS[tech].effects);
}

/** Stats de un tipo de unidad para una nación. No modificar el objeto devuelto. */
export function unitStats(techs: readonly TechId[], unit: UnitType): UnitTypeDef {
  if (techs.length === 0) return UNIT_TYPES[unit];
  // Los efectos son multiplicativos: el orden de investigación no importa.
  const key = [...techs].sort().join('|');
  let byUnit = statsCache.get(key);
  if (!byUnit) {
    byUnit = new Map();
    statsCache.set(key, byUnit);
  }
  let stats = byUnit.get(unit);
  if (!stats) {
    stats = computeUnitStats(techs, unit);
    byUnit.set(unit, stats);
  }
  return stats;
}

function computeUnitStats(techs: readonly TechId[], unit: UnitType): UnitTypeDef {
  const base = UNIT_TYPES[unit];
  let stats: UnitTypeDef | null = null;
  for (const effect of effectsOf(techs)) {
    if (effect.type !== 'unitStat' || effect.unit !== unit) continue;
    stats ??= structuredClone(base);
    const m = effect.multiplier;
    switch (effect.stat) {
      case 'speed':
        stats.speedKmPerTick *= m;
        break;
      case 'hp':
        stats.hp *= m;
        break;
      case 'defense':
        stats.defense *= m;
        break;
      case 'damage':
        for (const armorClass of Object.keys(stats.damage) as (keyof UnitTypeDef['damage'])[]) {
          if (!effect.armorClass || effect.armorClass === armorClass) stats.damage[armorClass] *= m;
        }
        break;
      case 'upkeep':
        for (const resource of RESOURCES) {
          const amount = stats.upkeep[resource];
          if (amount !== undefined) stats.upkeep[resource] = amount * m;
        }
        break;
    }
  }
  return stats ?? base;
}

function scale(cost: Partial<Resources>, multiplier: number): Partial<Resources> {
  if (multiplier === 1) return cost;
  const scaled: Partial<Resources> = {};
  for (const resource of RESOURCES) {
    const amount = cost[resource];
    if (amount !== undefined) scaled[resource] = amount * multiplier;
  }
  return scaled;
}

/** Coste de reclutar una unidad de ese tipo. */
export function unitCost(techs: readonly TechId[], unit: UnitType): Partial<Resources> {
  let multiplier = 1;
  for (const effect of effectsOf(techs)) {
    if (
      effect.type === 'cost' &&
      effect.target === 'unit' &&
      (!effect.unit || effect.unit === unit)
    ) {
      multiplier *= effect.multiplier;
    }
  }
  return scale(UNIT_TYPES[unit].cost, multiplier);
}

/** Coste de construir (o subir a) ese nivel de un edificio; undefined si el nivel no existe. */
export function buildingCost(
  techs: readonly TechId[],
  building: BuildingType,
  level: number,
): Partial<Resources> | undefined {
  const data = buildingLevel(building, level);
  if (!data) return undefined;
  let multiplier = 1;
  for (const effect of effectsOf(techs)) {
    if (
      effect.type === 'cost' &&
      effect.target === 'building' &&
      (!effect.building || effect.building === building)
    ) {
      multiplier *= effect.multiplier;
    }
  }
  return scale(data.cost, multiplier);
}

/**
 * La nación obtiene la tecnología (investigada o robada). Si sube el hp de una unidad, las
 * unidades existentes de ese tipo conservan su proporción de vida.
 */
export function completeTech(state: GameState, nationId: NationId, tech: TechId): void {
  const nation = state.nations[nationId];
  if (!nation || nation.techs.includes(tech)) return;
  nation.techs.push(tech);
  for (const effect of TECHS[tech].effects) {
    if (effect.type !== 'unitStat' || effect.stat !== 'hp') continue;
    for (const army of Object.values(state.armies)) {
      if (army.owner !== nationId) continue;
      for (const unit of army.units) {
        if (unit.type === effect.unit) unit.strength *= effect.multiplier;
      }
    }
  }
}

/** Multiplicador de la producción de un recurso. */
export function productionMultiplier(techs: readonly TechId[], resource: Resource): number {
  let multiplier = 1;
  for (const effect of effectsOf(techs)) {
    if (effect.type === 'production' && effect.resource === resource)
      multiplier *= effect.multiplier;
  }
  return multiplier;
}
