import type { ArmorClass, Resources, TechId, UnitType } from '../types';

export interface UnitTypeDef {
  name: string;
  speedKmPerTick: number;
  hp: number;
  /** Daño por tick a plena fuerza contra cada clase de objetivo. */
  damage: Record<ArmorClass, number>;
  /** Reduce el daño recibido: daño / (1 + defensa / 10). */
  defense: number;
  armorClass: ArmorClass;
  visionKm: number;
  /** Consumo por tick. */
  upkeep: Partial<Resources>;
  /** Coste de reclutar una unidad. */
  cost: Partial<Resources>;
  /** Ticks de reclutamiento con cuartel de nivel 1 (los niveles superiores lo reducen). */
  recruitTicks: number;
  /** Tecnología necesaria para reclutarla; sin indicar, disponible desde el principio. */
  requiresTech?: TechId;
}

// Coste ponderado (RESOURCE_WEIGHTS): infantería 45, artillería 49 (×1,1), blindados 99 (×2,2),
// blindado medio 124 (×2,8).
// Nadie lee estos valores directamente: los stats efectivos (con tecnologías) salen de techs.ts.
export const UNIT_TYPES: Record<UnitType, UnitTypeDef> = {
  infantry: {
    name: 'Infantería',
    speedKmPerTick: 4,
    hp: 100,
    damage: { unarmored: 3, armored: 2.5, air: 0.5, naval: 0, building: 1 },
    defense: 2,
    armorClass: 'unarmored',
    visionKm: 100,
    upkeep: { food: 0.5, manpower: 0.1, money: 0.1 },
    cost: { money: 20, food: 10, manpower: 10 },
    recruitTicks: 12,
  },
  armor: {
    name: 'Blindados',
    speedKmPerTick: 8,
    hp: 150,
    damage: { unarmored: 6, armored: 4, air: 0, naval: 0, building: 2 },
    defense: 4,
    armorClass: 'armored',
    visionKm: 100,
    upkeep: { oil: 1, money: 0.5, food: 0.2 },
    cost: { money: 25, steel: 22, oil: 13, manpower: 10 },
    recruitTicks: 24,
  },
  artillery: {
    name: 'Artillería',
    speedKmPerTick: 3,
    hp: 80,
    damage: { unarmored: 5, armored: 2, air: 0, naval: 1, building: 6 },
    defense: 1,
    armorClass: 'unarmored',
    visionKm: 120,
    upkeep: { steel: 0.3, money: 0.2, food: 0.2 },
    cost: { money: 16, steel: 16, manpower: 6 },
    recruitTicks: 18,
  },
  mediumArmor: {
    name: 'Blindado medio',
    speedKmPerTick: 7,
    hp: 200,
    damage: { unarmored: 7, armored: 5.5, air: 0, naval: 0, building: 2.5 },
    defense: 5,
    armorClass: 'armored',
    visionKm: 100,
    upkeep: { oil: 1.3, money: 0.6, food: 0.2 },
    cost: { money: 32, steel: 30, oil: 16, manpower: 10 },
    recruitTicks: 30,
    requiresTech: 'mediumTank',
  },
};
