import type { BuildingType, Posture, TechId } from '../types';

export type Personality = 'aggressive' | 'defensive' | 'economic';

/** Partes del presupuesto disponible (lo que excede la reserva): cada decisión gasta de la suya. */
export type BudgetShare = 'economy' | 'army' | 'research' | 'intel' | 'aid';

/**
 * Parámetros de un bot. Las tres personalidades usan el mismo código y solo cambian estos datos.
 * Las proporciones van de 0 a 1.
 */
export interface BotParams {
  /** Cada cuántos ticks decide (un jugador humano tampoco da órdenes cada hora). */
  thinkEveryTicks: number;
  /** Reparto de lo que sobra por encima de la reserva. La suma puede no ser 1. */
  shares: Record<BudgetShare, number>;
  /** La reserva de cada recurso cubre los gastos de estos ticks (más `reserveFloor`). */
  reserveTicks: number;
  reserveFloor: number;

  // Economía
  /** Peso de cada edificio (y de la infraestructura) al elegir qué construir. */
  buildWeights: Record<BuildingType | 'infrastructure', number>;
  /** Construcciones como mucho por decisión. */
  buildsPerThink: number;

  // Reclutamiento
  /** Ejército deseado: unidades por provincia propia más una base fija. */
  unitsPerProvince: number;
  baseUnits: number;
  /** Mezcla deseada (proporción de cada tipo; el blindado medio sustituye al blindado). */
  unitMix: { infantry: number; armor: number; artillery: number };
  /** El ejército puede gastar las reservas de comida y petróleo en este número de ticks. */
  sustainTicks: number;

  // Investigación
  techOrder: TechId[];

  // Militar
  /** Poder propio necesario frente a la defensa estimada para atacar. */
  attackRatio: number;
  /** Poder propio deseado frente a la amenaza en una provincia propia. */
  defenseRatio: number;
  /** En combate se retira si su poder es menor que esta fracción del enemigo... */
  retreatRatio: number;
  /** ...o si su moral baja de este valor (el motor lo retira solo a 20). */
  retreatMorale: number;
  /** Distancia máxima (km por carretera) a la que manda ejércitos a atacar o defender. */
  operationRangeKm: number;
  /** Ataques nuevos como mucho por decisión. */
  attacksPerThink: number;
  /** Unidades que deja de guarnición en cada capital (más si está amenazada). */
  garrisonUnits: number;
  /** Un ejército con menos unidades se considera pequeño y se agrupa. */
  minArmyUnits: number;
  attackPosture: Posture;

  // Logística
  /** Coste de suministro máximo de la provincia objetivo (el suministro completo llega hasta 3). */
  maxSupplyCost: number;
  /** Por debajo de este suministro vuelve a la red. */
  lowSupply: number;

  // Inteligencia
  /** Probabilidad de pedir reconocimiento de un objetivo que no se ve con detalle. */
  reconChance: number;
  /** Probabilidad por decisión de lanzar una misión de espionaje. */
  spyChance: number;

  // Diplomacia
  /** Va perdiendo si su coalición pesa menos que esta fracción de la enemiga... */
  losingRatio: number;
  /** ...o si le quedan menos de esta fracción de sus provincias iniciales. */
  losingProvinces: number;
  /** Acepta la paz aunque no vaya perdiendo, si tampoco va ganando claramente. */
  peaceful: boolean;
  allianceChance: number;
  /** Probabilidad por decisión de declarar la guerra a un vecino en paz mucho más débil. */
  warChance: number;
  /** Probabilidad por decisión de pedir cambiar de bando cuando va perdiendo. */
  disloyalty: number;
  /** Fracción del excedente que envía a un aliado en apuros. */
  aidFraction: number;
  /** Ticks sin repetir una propuesta a la misma nación después de que la rechace (o caduque). */
  proposalCooldownTicks: number;
}

const BASE: BotParams = {
  thinkEveryTicks: 6,
  shares: { economy: 0.35, army: 0.45, research: 0.15, intel: 0.05, aid: 0.1 },
  reserveTicks: 48,
  reserveFloor: 30,
  buildWeights: {
    factory: 3,
    barracks: 2,
    fortification: 1,
    depot: 1,
    intelligenceOffice: 1,
    port: 0.2,
    infrastructure: 1,
  },
  buildsPerThink: 2,
  unitsPerProvince: 2.5,
  baseUnits: 6,
  unitMix: { infantry: 0.5, armor: 0.25, artillery: 0.25 },
  sustainTicks: 240,
  techOrder: [
    'assemblyLine',
    'improvedArmor',
    'fieldArtillery',
    'refining',
    'improvedFactories',
    'mediumTank',
  ],
  attackRatio: 1.4,
  defenseRatio: 1,
  retreatRatio: 0.5,
  retreatMorale: 35,
  operationRangeKm: 300,
  attacksPerThink: 1,
  garrisonUnits: 2,
  minArmyUnits: 4,
  attackPosture: 'hold',
  maxSupplyCost: 3,
  lowSupply: 40,
  reconChance: 0.7,
  spyChance: 0.08,
  losingRatio: 0.5,
  losingProvinces: 0.6,
  peaceful: false,
  allianceChance: 0.15,
  warChance: 0,
  disloyalty: 0.01,
  aidFraction: 0.3,
  proposalCooldownTicks: 72,
};

export const PERSONALITIES: Record<Personality, BotParams> = {
  aggressive: {
    ...BASE,
    shares: { economy: 0.2, army: 0.65, research: 0.1, intel: 0.05, aid: 0.05 },
    buildWeights: { ...BASE.buildWeights, factory: 2, barracks: 3, fortification: 0.3 },
    unitsPerProvince: 3.5,
    baseUnits: 8,
    unitMix: { infantry: 0.4, armor: 0.35, artillery: 0.25 },
    techOrder: [
      'improvedArmor',
      'mediumTank',
      'fieldArtillery',
      'assemblyLine',
      'refining',
      'improvedFactories',
    ],
    attackRatio: 1.1,
    defenseRatio: 0.8,
    retreatRatio: 0.35,
    retreatMorale: 28,
    attacksPerThink: 2,
    garrisonUnits: 0,
    attackPosture: 'assault',
    maxSupplyCost: 4,
    reconChance: 0.4,
    spyChance: 0.05,
    losingRatio: 0.35,
    losingProvinces: 0.45,
    allianceChance: 0.1,
    warChance: 0.03,
    disloyalty: 0.005,
    aidFraction: 0.15,
  },
  defensive: {
    ...BASE,
    shares: { economy: 0.35, army: 0.45, research: 0.15, intel: 0.05, aid: 0.15 },
    buildWeights: { ...BASE.buildWeights, fortification: 3, depot: 1.5, infrastructure: 1.5 },
    unitsPerProvince: 2.5,
    unitMix: { infantry: 0.5, armor: 0.15, artillery: 0.35 },
    techOrder: [
      'fieldArtillery',
      'assemblyLine',
      'improvedArmor',
      'refining',
      'improvedFactories',
      'mediumTank',
    ],
    attackRatio: 1.8,
    defenseRatio: 1.3,
    retreatRatio: 0.6,
    retreatMorale: 40,
    garrisonUnits: 4,
    attackPosture: 'hold',
    maxSupplyCost: 2.5,
    reconChance: 0.9,
    peaceful: true,
    allianceChance: 0.25,
  },
  economic: {
    ...BASE,
    shares: { economy: 0.55, army: 0.3, research: 0.2, intel: 0.05, aid: 0.1 },
    buildWeights: {
      ...BASE.buildWeights,
      factory: 5,
      intelligenceOffice: 1.5,
      infrastructure: 1.5,
    },
    buildsPerThink: 3,
    unitsPerProvince: 1.6,
    baseUnits: 5,
    unitMix: { infantry: 0.6, armor: 0.2, artillery: 0.2 },
    techOrder: [
      'assemblyLine',
      'improvedFactories',
      'refining',
      'fieldArtillery',
      'improvedArmor',
      'mediumTank',
    ],
    attackRatio: 1.6,
    garrisonUnits: 3,
    spyChance: 0.12,
    peaceful: true,
    allianceChance: 0.3,
    aidFraction: 0.4,
  },
};
