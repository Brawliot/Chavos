import type { ArmorClass, BuildingType, Resource, Resources, TechId, UnitType } from '../types';

/** Stat de unidad que puede modificar una tecnología. */
export type UnitStat = 'speed' | 'hp' | 'defense' | 'damage' | 'upkeep';

/**
 * Efectos de una tecnología. Los aplica techs.ts (stats, costes y producción efectivos); el
 * árbol crece solo con datos.
 */
export type TechEffect =
  /** Informativo para la interfaz: la unidad indica en sus datos que requiere esta tecnología. */
  | { type: 'unlockUnit'; unit: UnitType }
  | { type: 'unlockBuilding'; building: BuildingType }
  /** Multiplica un stat. En 'damage', `armorClass` limita a una clase de objetivo (si no, todas). */
  | {
      type: 'unitStat';
      unit: UnitType;
      stat: UnitStat;
      multiplier: number;
      armorClass?: ArmorClass;
    }
  | { type: 'production'; resource: Resource; multiplier: number }
  /** Multiplica el coste. Sin `unit`/`building` se aplica a todas las unidades o edificios. */
  | { type: 'cost'; target: 'unit'; unit?: UnitType; multiplier: number }
  | { type: 'cost'; target: 'building'; building?: BuildingType; multiplier: number };

export interface TechDef {
  name: string;
  branch: 'military' | 'industry';
  cost: Partial<Resources>;
  ticks: number;
  /** Tecnologías que hay que tener completadas antes de investigarla. */
  requires: TechId[];
  effects: TechEffect[];
}

// Los costes son de money y steel: el petróleo, escaso, queda para los blindados.
export const TECHS: Record<TechId, TechDef> = {
  // Rama militar: blindaje mejorado → blindado mejorado; artillería de campaña.
  improvedArmor: {
    name: 'Blindaje mejorado',
    branch: 'military',
    cost: { money: 150, steel: 100 },
    ticks: 48,
    requires: [],
    effects: [{ type: 'unitStat', unit: 'armor', stat: 'hp', multiplier: 1.1 }],
  },
  fieldArtillery: {
    name: 'Artillería de campaña',
    branch: 'military',
    cost: { money: 150, steel: 80 },
    ticks: 48,
    requires: [],
    effects: [{ type: 'unitStat', unit: 'artillery', stat: 'damage', multiplier: 1.1 }],
  },
  mediumTank: {
    name: 'Blindado mejorado',
    branch: 'military',
    cost: { money: 280, steel: 170 },
    ticks: 72,
    requires: ['improvedArmor'],
    effects: [{ type: 'unlockUnit', unit: 'mediumArmor' }],
  },
  // Rama industrial: producción en cadena → fábricas mejoradas; refinado.
  assemblyLine: {
    name: 'Producción en cadena',
    branch: 'industry',
    cost: { money: 200, steel: 60 },
    ticks: 48,
    requires: [],
    effects: [{ type: 'cost', target: 'unit', multiplier: 0.9 }],
  },
  refining: {
    name: 'Refinado',
    branch: 'industry',
    cost: { money: 150, steel: 60 },
    ticks: 48,
    requires: [],
    effects: [{ type: 'production', resource: 'oil', multiplier: 1.15 }],
  },
  improvedFactories: {
    name: 'Fábricas mejoradas',
    branch: 'industry',
    cost: { money: 220, steel: 80 },
    ticks: 60,
    requires: ['assemblyLine'],
    effects: [{ type: 'production', resource: 'steel', multiplier: 1.1 }],
  },
};
