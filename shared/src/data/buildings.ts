import type { BuildingType, Resources, TechId } from '../types';

/**
 * Datos de un nivel de edificio. Los valores son los del nivel completo, no se suman a los
 * de los niveles anteriores. Los efectos opcionales los lee el sistema correspondiente:
 * - production: recursos extra por tick (rules/production.ts).
 * - recruitTimeMultiplier: multiplica los ticks de reclutamiento (actions/handlers.ts).
 * - defenderDamageTaken: multiplica el daño que recibe el defensor de la provincia; se
 *   convierte en efectos especiales de combate (data/rules.ts, SPECIAL_EFFECTS).
 * - supplySource: la provincia es fuente de suministro mientras le quede reserva (supply.ts).
 * - supplyReserve y reserveRefillPerTick: reserva máxima del depósito y cuánto se rellena por tick
 *   si está conectado con una capital (rules/supply.ts).
 * - seaCapacity: capacidad de las rutas marítimas de la provincia; una ruta usa la del puerto de
 *   menor nivel de sus dos extremos (supply.ts).
 * - spySuccessBonus: suma a la probabilidad de éxito de las misiones propias y resta a la de ser
 *   descubierto (intel.ts).
 * - counterIntelligence: resta a la probabilidad de éxito de las misiones enemigas contra la
 *   nación y suma a la de descubrirlas (intel.ts).
 */
export interface BuildingLevel {
  /** Coste de construir este nivel (o de subir a él). */
  cost: Partial<Resources>;
  ticks: number;
  /** Mantenimiento por tick. Si a la nación le falta alguno, el edificio no produce. */
  upkeep: Partial<Resources>;
  production?: Partial<Resources>;
  recruitTimeMultiplier?: number;
  defenderDamageTaken?: number;
  supplySource?: boolean;
  supplyReserve?: number;
  reserveRefillPerTick?: number;
  seaCapacity?: number;
  spySuccessBonus?: number;
  counterIntelligence?: number;
}

export interface BuildingDef {
  name: string;
  /** Tecnología necesaria para construirlo; sin indicar, disponible desde el principio. */
  requiresTech?: TechId;
  /** Solo se puede construir en una capital de la nación. */
  capitalOnly?: boolean;
  /** Como mucho uno por nación (contando los que están en cola). */
  onePerNation?: boolean;
  /** Solo en provincias con alguna ruta marítima. */
  requiresSeaRoute?: boolean;
  /** levels[0] es el nivel 1. El nivel máximo es levels.length. */
  levels: BuildingLevel[];
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  factory: {
    name: 'Fábrica',
    levels: [
      {
        cost: { money: 100, steel: 50 },
        ticks: 24,
        upkeep: { money: 1 },
        production: { steel: 2, money: 3 },
      },
      {
        cost: { money: 150, steel: 80 },
        ticks: 36,
        upkeep: { money: 2 },
        production: { steel: 4, money: 6 },
      },
      {
        cost: { money: 220, steel: 120 },
        ticks: 48,
        upkeep: { money: 3 },
        production: { steel: 6, money: 9 },
      },
    ],
  },
  barracks: {
    name: 'Cuartel',
    levels: [
      {
        cost: { money: 80, steel: 20 },
        ticks: 24,
        upkeep: { money: 1, food: 1 },
        recruitTimeMultiplier: 1,
      },
      {
        cost: { money: 120, steel: 40 },
        ticks: 36,
        upkeep: { money: 1.5, food: 1.5 },
        recruitTimeMultiplier: 0.8,
      },
      {
        cost: { money: 180, steel: 60 },
        ticks: 48,
        upkeep: { money: 2, food: 2 },
        recruitTimeMultiplier: 0.6,
      },
    ],
  },
  fortification: {
    name: 'Fortificación',
    levels: [
      {
        cost: { money: 60, steel: 60 },
        ticks: 24,
        upkeep: { steel: 0.5 },
        defenderDamageTaken: 0.85,
      },
      {
        cost: { money: 90, steel: 100 },
        ticks: 36,
        upkeep: { steel: 1 },
        defenderDamageTaken: 0.75,
      },
      {
        cost: { money: 130, steel: 150 },
        ticks: 48,
        upkeep: { steel: 1.5 },
        defenderDamageTaken: 0.65,
      },
    ],
  },
  depot: {
    name: 'Depósito',
    levels: [
      {
        cost: { money: 80, steel: 30 },
        ticks: 24,
        upkeep: { money: 1, food: 0.5 },
        supplySource: true,
        supplyReserve: 300,
        reserveRefillPerTick: 10,
      },
      {
        cost: { money: 120, steel: 50 },
        ticks: 36,
        upkeep: { money: 1.5, food: 0.75 },
        supplySource: true,
        supplyReserve: 600,
        reserveRefillPerTick: 20,
      },
      {
        cost: { money: 170, steel: 70 },
        ticks: 48,
        upkeep: { money: 2, food: 1 },
        supplySource: true,
        supplyReserve: 1000,
        reserveRefillPerTick: 30,
      },
    ],
  },
  intelligenceOffice: {
    name: 'Oficina de inteligencia',
    capitalOnly: true,
    onePerNation: true,
    levels: [
      {
        cost: { money: 120, steel: 20 },
        ticks: 24,
        upkeep: { money: 1.5 },
        spySuccessBonus: 0.1,
        counterIntelligence: 0.1,
      },
      {
        cost: { money: 180, steel: 40 },
        ticks: 36,
        upkeep: { money: 2.5 },
        spySuccessBonus: 0.2,
        counterIntelligence: 0.2,
      },
      {
        cost: { money: 260, steel: 60 },
        ticks: 48,
        upkeep: { money: 3.5 },
        spySuccessBonus: 0.3,
        counterIntelligence: 0.3,
      },
    ],
  },
  port: {
    name: 'Puerto',
    requiresSeaRoute: true,
    // Menos capacidad que la tierra: una provincia de llanura con infraestructura 1 lleva 10.
    levels: [
      { cost: { money: 100, steel: 40 }, ticks: 24, upkeep: { money: 1 }, seaCapacity: 4 },
      { cost: { money: 150, steel: 70 }, ticks: 36, upkeep: { money: 1.5 }, seaCapacity: 8 },
      { cost: { money: 220, steel: 100 }, ticks: 48, upkeep: { money: 2 }, seaCapacity: 12 },
    ],
  },
};

/** Datos del nivel `level` (1..max) de un edificio, o undefined si no existe. */
export function buildingLevel(building: BuildingType, level: number): BuildingLevel | undefined {
  return BUILDINGS[building].levels[level - 1];
}
