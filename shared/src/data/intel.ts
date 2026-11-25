import type { Resources, SpyMissionType } from '../types';

export const INTEL = {
  /** Se olvida lo visto hace más de estos ticks. */
  memoryTicks: 168,
  /** Tamaño aproximado por número de unidades: hasta `small` pequeño, hasta `medium` mediano. */
  armySize: { small: 3, medium: 8 },
  /** Reconocimiento: no se descubre y siempre tiene éxito. */
  reconnaissance: {
    cost: { money: 40, oil: 10 } as Partial<Resources>,
    ticks: 6,
    /** Ticks durante los que se ve el detalle de la provincia y sus ejércitos. */
    revealTicks: 24,
    /** Distancia máxima (por la red de provincias) desde territorio propio o aliado. */
    rangeKm: 250,
  },
  /** Las probabilidades de las misiones nunca salen de este rango. */
  minChance: 0.05,
  maxChance: 0.95,
  /** Reputación que pierde quien es descubierto espiando. */
  discoveredReputationPenalty: 10,
  /** Los informes se borran pasados estos ticks desde que se hicieron. */
  reportRetentionTicks: 336,
} as const;

export interface SpyMissionDef {
  name: string;
  cost: Partial<Resources>;
  ticks: number;
  /** Probabilidad base de éxito y de ser descubierto (0-1). */
  baseSuccess: number;
  baseDetection: number;
  /** Ticks durante los que revela información (si revela algo). */
  revealTicks?: number;
}

/**
 * Misiones de espionaje. Su efecto al tener éxito está en intel.ts (MISSION_EFFECTS); añadir una
 * misión es añadir su tipo, sus datos aquí y su efecto allí.
 */
export const SPY_MISSIONS: Record<SpyMissionType, SpyMissionDef> = {
  stealIntel: {
    name: 'Robar informes',
    cost: { money: 60 },
    ticks: 12,
    baseSuccess: 0.6,
    baseDetection: 0.25,
    revealTicks: 72,
  },
  stealTech: {
    name: 'Robar tecnología',
    cost: { money: 150, steel: 30 },
    ticks: 36,
    baseSuccess: 0.3,
    baseDetection: 0.4,
  },
  sabotage: {
    name: 'Sabotaje',
    cost: { money: 100, steel: 20 },
    ticks: 24,
    baseSuccess: 0.45,
    baseDetection: 0.35,
  },
  intercept: {
    name: 'Interceptar comunicaciones',
    cost: { money: 50 },
    ticks: 12,
    baseSuccess: 0.55,
    baseDetection: 0.2,
    revealTicks: 72,
  },
};
