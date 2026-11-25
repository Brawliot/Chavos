import type {
  BuildingType,
  Formation,
  Posture,
  Resource,
  Resources,
  Terrain,
  UnitType,
} from '../types';
import { BUILDINGS } from './buildings';

export const RESOURCES: readonly Resource[] = ['money', 'food', 'oil', 'steel', 'manpower'];

/**
 * speed: multiplica la velocidad al entrar en la provincia.
 * damageTaken: multiplica el daño que recibe el dueño de la provincia o sus aliados (el defensor).
 * armoredAttack: multiplica el daño que hacen aquí las unidades blindadas.
 */
export const TERRAIN: Record<
  Terrain,
  { passable: boolean; speed: number; damageTaken: number; armoredAttack: number }
> = {
  plains: { passable: true, speed: 1, damageTaken: 1, armoredAttack: 1.2 },
  forest: { passable: true, speed: 0.7, damageTaken: 0.8, armoredAttack: 0.7 },
  mountain: { passable: true, speed: 0.5, damageTaken: 0.6, armoredAttack: 0.5 },
  city: { passable: true, speed: 0.9, damageTaken: 0.7, armoredAttack: 0.6 },
  coast: { passable: true, speed: 0.9, damageTaken: 0.9, armoredAttack: 1 },
};

/**
 * needsEntrenchment: attack y damageTaken se aplican en proporción al nivel de
 * atrincheramiento del ejército (0 = como en línea, 1 = efecto completo). speed se aplica siempre.
 */
export const FORMATIONS: Record<
  Formation,
  { speed: number; attack: number; damageTaken: number; needsEntrenchment?: boolean }
> = {
  line: { speed: 1, attack: 1, damageTaken: 1 },
  column: { speed: 1.5, attack: 0.7, damageTaken: 1.3 },
  dispersed: { speed: 0.9, attack: 0.8, damageTaken: 0.8 },
  entrenched: { speed: 0.5, attack: 0.9, damageTaken: 0.7, needsEntrenchment: true },
  wedge: { speed: 1.1, attack: 1.3, damageTaken: 1.2 },
};

export const POSTURES: Record<Posture, { attack: number; damageTaken: number }> = {
  assault: { attack: 1.2, damageTaken: 1.2 },
  defend: { attack: 0.8, damageTaken: 0.8 },
  flank: { attack: 1.15, damageTaken: 1.15 },
  hold: { attack: 1, damageTaken: 1 },
};

/**
 * Efecto especial: el ejército `holder` aplica `multiplier` a `stat` cuando se cumple `when`.
 * - damageDealt: daño que hace; `when` se refiere al objetivo.
 * - damageTaken: daño que recibe; `when` se refiere al atacante.
 * - terrainBonus: la reducción de daño del terreno al defender (1 − TERRAIN.damageTaken).
 * holder.defendingBuilding: la nación del ejército o un aliado es dueño de la provincia del combate y esta
 * tiene ese edificio exactamente a ese nivel.
 */
export interface SpecialEffect {
  holder: {
    formation?: Formation;
    posture?: Posture;
    /** Solo las unidades de ese tipo del ejército (la que hace o recibe el daño). */
    unitType?: UnitType;
    defendingBuilding?: { building: BuildingType; level: number };
  };
  /** Composición del ejército del holder. */
  holderArmy?: {
    /** Tiene al menos N tipos de unidad distintos. */
    minUnitTypes?: number;
    /** Contiene al menos una unidad de ese tipo. */
    hasUnitType?: UnitType;
  };
  stat: 'damageDealt' | 'damageTaken' | 'terrainBonus';
  multiplier: number;
  when?: {
    enemyFormation?: Formation;
    enemyPosture?: Posture;
    enemyUnitType?: UnitType;
    /** El enemigo defiende una provincia suya o aliada que tiene ese edificio (cualquier nivel). */
    enemyDefendsBuilding?: BuildingType;
  };
}

const COMBAT_EFFECTS: SpecialEffect[] = [
  {
    holder: { formation: 'dispersed' },
    stat: 'damageTaken',
    multiplier: 0.5,
    when: { enemyUnitType: 'artillery' },
  },
  { holder: { posture: 'defend' }, stat: 'terrainBonus', multiplier: 1.5 },
  {
    holder: { formation: 'wedge' },
    stat: 'damageDealt',
    multiplier: 1.2,
    when: { enemyFormation: 'line' },
  },
  {
    holder: { formation: 'wedge' },
    stat: 'damageTaken',
    multiplier: 1.3,
    when: { enemyUnitType: 'artillery' },
  },
  // Triángulo de posturas: asalto > flanqueo > defensa > asalto. Mantener queda en medio:
  // las tres tienen la misma relación ataque/daño recibido que mantener (1,0).
  {
    holder: { posture: 'assault' },
    stat: 'damageDealt',
    multiplier: 1.3,
    when: { enemyPosture: 'flank' },
  },
  {
    holder: { posture: 'flank' },
    stat: 'damageDealt',
    multiplier: 1.35,
    when: { enemyFormation: 'entrenched' },
  },
  {
    holder: { posture: 'flank' },
    stat: 'damageDealt',
    multiplier: 1.3,
    when: { enemyPosture: 'defend' },
  },
  {
    holder: { posture: 'defend' },
    stat: 'damageDealt',
    multiplier: 1.3,
    when: { enemyPosture: 'assault' },
  },
  // Armas combinadas: un ejército con varios tipos de unidad hace más daño.
  { holder: {}, holderArmy: { minUnitTypes: 2 }, stat: 'damageDealt', multiplier: 1.15 },
  // Protección: la infantería cubre a la artillería de su ejército.
  {
    holder: { unitType: 'artillery' },
    holderArmy: { hasUnitType: 'infantry' },
    stat: 'damageTaken',
    multiplier: 0.5,
  },
  // Artillería: rompe posiciones preparadas. Si se cumplen las dos condiciones, ×2,25.
  {
    holder: { unitType: 'artillery' },
    stat: 'damageDealt',
    multiplier: 1.5,
    when: { enemyFormation: 'entrenched' },
  },
  {
    holder: { unitType: 'artillery' },
    stat: 'damageDealt',
    multiplier: 1.5,
    when: { enemyDefendsBuilding: 'fortification' },
  },
];

/**
 * Valor relativo de cada recurso para comparar costes: lo usan los indicadores (poder, producción,
 * ayuda) y shared/scripts/balance.ts ("a igual coste ponderado"). No cambia ninguna regla del tick.
 */
export const RESOURCE_WEIGHTS: Record<Resource, number> = {
  money: 1,
  food: 1,
  manpower: 1.5,
  steel: 1.5,
  oil: 2,
};

/** Cada nivel de edificio con defenderDamageTaken (la fortificación) es un efecto especial. */
function buildingDefenseEffects(): SpecialEffect[] {
  return (Object.keys(BUILDINGS) as BuildingType[]).flatMap((building) =>
    BUILDINGS[building].levels.flatMap((level, index) =>
      level.defenderDamageTaken === undefined
        ? []
        : [
            {
              holder: { defendingBuilding: { building, level: index + 1 } },
              stat: 'damageTaken' as const,
              multiplier: level.defenderDamageTaken,
            },
          ],
    ),
  );
}

export const SPECIAL_EFFECTS: readonly SpecialEffect[] = [
  ...COMBAT_EFFECTS,
  ...buildingDefenseEffects(),
];

export const RULES = {
  /** Ticks de ocupación sin enemigos para conquistar una provincia. */
  captureTicks: 12,
  supplyGainPerTick: 5,
  supplyLossPerTick: 5,
  /** Suministro perdido por tick si la nación no puede pagar el consumo. */
  shortageSupplyLossPerTick: 10,
  /** Moral recuperada por tick con suministro y fuera de combate. */
  moraleRecoveryPerTick: 3,
  unsuppliedMoraleLossPerTick: 1,
  /** Fracción del hp máximo que pierde cada unidad por tick con suministro 0. */
  attritionPerTick: 0.01,
  /** Por debajo de esta moral el ejército se retira (o se rinde si no puede). */
  retreatMorale: 20,
  combatMoraleLossPerTick: 0.25,
  /** Moral perdida por cada 1% de fuerza perdida en un tick. */
  combatMoraleLossPerPercentLost: 1,
  /** Variación aleatoria del ataque en cada tick: ±10%. */
  combatRandomness: 0.2,
  /** Fortuna de la batalla: factor de daño de cada nación, sorteado al entrar en el combate. */
  battleFortune: { min: 0.8, max: 1.2 },
  /** Ticks quieto en formación atrincherada hasta el atrincheramiento completo. */
  entrenchTicks: 12,
  /** Ticks de retirada durante los que el enemigo de la provincia sigue haciendo daño. */
  pursuitTicks: 3,
  /** Tope del multiplicador de persecución (velocidad perseguidor / velocidad propia). */
  pursuitMaxFactor: 2,
  provinceVisionKm: 100,
  /** Fracción del coste pagado que se devuelve al cancelar una acción. */
  actionRefund: 0.5,
  /** Acciones como máximo en cada cola (incluida la que está en curso). */
  actionQueueLimit: 5,
  /** Mano de obra por tick por cada mil habitantes de una provincia. */
  manpowerPerThousandPopulation: 0.1,
  /** Unidades como máximo en una orden de reclutamiento. */
  maxRecruitBatch: 5,
} as const;

/**
 * Producción por tick de cada terreno por cada mil habitantes (además de la mano de obra,
 * que depende solo de la población).
 */
export const TERRAIN_PRODUCTION: Record<Terrain, Partial<Resources>> = {
  plains: { food: 0.3, money: 0.02 },
  forest: { steel: 0.1, money: 0.05 },
  mountain: { steel: 0.3 },
  city: { money: 0.2, steel: 0.04 },
  coast: { food: 0.1, money: 0.1, oil: 0.07 },
};
