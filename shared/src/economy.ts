import { buildingLevel } from './data/buildings';
import { RESOURCES, RULES, TERRAIN_PRODUCTION } from './data/rules';
import { SOCIETY } from './data/society';
import { productionMultiplier } from './techs';
import type { BuildingType, Economy, Nation, Province, Resource, Resources } from './types';

export function emptyResources(): Resources {
  return { money: 0, food: 0, oil: 0, steel: 0, manpower: 0 };
}

export function emptyEconomy(): Economy {
  return { income: emptyResources(), expenses: emptyResources(), balance: emptyResources() };
}

/** Suma un ingreso del tick a los recursos y al balance de la nación. */
export function earn(nation: Nation, resource: Resource, amount: number): void {
  nation.resources[resource] += amount;
  nation.economy.income[resource] += amount;
  nation.economy.balance[resource] += amount;
}

/**
 * Cobra un gasto del tick. Los recursos no bajan de 0: se paga lo que haya. Devuelve lo pagado,
 * que es lo que se anota como gasto.
 */
export function spend(nation: Nation, resource: Resource, amount: number): number {
  const paid = Math.min(amount, nation.resources[resource]);
  nation.resources[resource] -= paid;
  nation.economy.expenses[resource] += paid;
  nation.economy.balance[resource] -= paid;
  return paid;
}

export function canAfford(resources: Resources, cost: Partial<Resources>): boolean {
  return RESOURCES.every((resource) => resources[resource] >= (cost[resource] ?? 0));
}

/** Edificios de la provincia con su nivel. */
export function buildingsOf(province: Province): [BuildingType, number][] {
  return (Object.keys(province.buildings) as BuildingType[]).flatMap((building) => {
    const level = province.buildings[building];
    return level ? [[building, level] as [BuildingType, number]] : [];
  });
}

/** Un edificio funciona si a la nación no le falta ninguno de los recursos de su mantenimiento. */
export function isBuildingActive(nation: Nation, upkeep: Partial<Resources>): boolean {
  return RESOURCES.every((resource) => !upkeep[resource] || nation.resources[resource] > 0);
}

/** Multiplicador de la producción según la estabilidad (0-100) de la provincia. */
export function stabilityFactor(stability: number): number {
  const min = SOCIETY.minStabilityProductionFactor;
  return min + ((1 - min) * stability) / 100;
}

/**
 * Producción de la provincia por tick: terreno × población, mano de obra y edificios activos,
 * multiplicada por las tecnologías del dueño y por su estabilidad.
 */
export function provinceProduction(province: Province, owner: Nation): Resources {
  const production = emptyResources();
  const rates = TERRAIN_PRODUCTION[province.terrain];
  for (const resource of RESOURCES) {
    production[resource] += (rates[resource] ?? 0) * province.population;
  }
  production.manpower += province.population * RULES.manpowerPerThousandPopulation;
  for (const [building, level] of buildingsOf(province)) {
    const data = buildingLevel(building, level);
    if (!data?.production || !isBuildingActive(owner, data.upkeep)) continue;
    for (const resource of RESOURCES) production[resource] += data.production[resource] ?? 0;
  }
  const stability = stabilityFactor(province.stability);
  for (const resource of RESOURCES) {
    production[resource] *= productionMultiplier(owner.techs, resource) * stability;
  }
  return production;
}
