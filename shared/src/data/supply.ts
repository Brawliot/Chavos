import type { Resources, Terrain } from '../types';

/**
 * Logística (rules/supply.ts y supply.ts).
 *
 * Capacidad: unidades a las que una provincia puede hacer llegar el suministro completo por tick.
 * Coste de paso: lo que cuesta entrar en una provincia por cada 100 km de conexión.
 * Demanda de un ejército: su número de unidades.
 */
export const SUPPLY = {
  /** Por nivel de infraestructura (0 a 3): capacidad base y multiplicador del coste de paso. */
  infrastructure: [
    { capacity: 5, costMultiplier: 1.5 },
    { capacity: 10, costMultiplier: 1 },
    { capacity: 20, costMultiplier: 0.75 },
    { capacity: 30, costMultiplier: 0.5 },
  ],
  /** Por terreno: multiplicadores de capacidad y coste de paso. */
  terrain: {
    plains: { capacity: 1, cost: 1 },
    forest: { capacity: 0.75, cost: 1.5 },
    mountain: { capacity: 0.5, cost: 2 },
    city: { capacity: 1.5, cost: 0.8 },
    coast: { capacity: 1, cost: 1 },
  } satisfies Record<Terrain, { capacity: number; cost: number }>,
  /** Capacidad de una provincia en combate o con un ejército enemigo. */
  contestedCapacityMultiplier: 0.25,
  /** Rutas marítimas: coste por cada 100 km. La capacidad la da el puerto (data/buildings.ts). */
  seaCostPer100Km: 0.5,
  /** Coste de ruta con el que aún llega el suministro completo. */
  fullSupplyCost: 3,
  /** Fracción del suministro que se pierde por cada punto de coste por encima de fullSupplyCost. */
  lossPerCost: 0.1,
  /** Fracción de la diferencia con el nivel entregable que se recorre cada tick. */
  approachRate: 0.2,
  /** Reserva de depósito que consume cada unidad abastecida desde él, por tick. */
  depotDrawPerUnit: 1,
  /** Infraestructura nueva: coste y ticks de subir a cada nivel (índice 0: nivel 1). */
  build: [
    { cost: { money: 60, steel: 20 }, ticks: 24 },
    { cost: { money: 100, steel: 40 }, ticks: 36 },
    { cost: { money: 160, steel: 70 }, ticks: 48 },
  ] satisfies { cost: Partial<Resources>; ticks: number }[],
  /** Niveles de infraestructura que pierde una provincia al ser conquistada. */
  conquestInfrastructureLoss: 1,
};
