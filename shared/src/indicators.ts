import { RESOURCE_WEIGHTS, RESOURCES } from './data/rules';
import { SCORING } from './data/scoring';
import { provinceProduction } from './economy';
import { alliesOf } from './relations';
import { createNetworkCache, type SupplyNetwork } from './supply';
import { techsOf, unitCost, unitStats } from './techs';
import type {
  Army,
  Aspect,
  Baseline,
  Dimension,
  GameState,
  Indicators,
  Matrix,
  Nation,
  Province,
  Resources,
} from './types';
import { totalStrength } from './world';

/**
 * Matriz de indicadores: 4 aspectos × 3 dimensiones, cada celda de 0 a 100 calculada por su
 * propia función. Los pesos están en data/scoring.ts.
 */

const ASPECTS: readonly Aspect[] = ['military', 'territorial', 'economic', 'geopolitical'];
const DIMENSIONS: readonly Dimension[] = ['strength', 'social', 'supply'];

function clamp100(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Puntuación de un valor respecto a su referencia inicial: 100 · r / (r + 1); igual → 50. */
export function versusBaseline(value: number, baseline: number): number {
  if (baseline <= 0) return value > 0 ? 100 : 50;
  const ratio = Math.max(0, value) / baseline;
  return (100 * ratio) / (ratio + 1);
}

/** Valor total de unos recursos con RESOURCE_WEIGHTS. */
export function weightedValue(resources: Partial<Resources>): number {
  return RESOURCES.reduce((sum, r) => sum + (resources[r] ?? 0) * RESOURCE_WEIGHTS[r], 0);
}

/** Media ponderada de pares [valor, peso]; 0 si no hay peso. */
function weightedMean(pairs: [number, number][]): number {
  const weight = pairs.reduce((sum, [, w]) => sum + w, 0);
  return weight > 0 ? pairs.reduce((sum, [v, w]) => sum + v * w, 0) / weight : 0;
}

function armiesOf(state: GameState, nation: Nation): Army[] {
  return Object.values(state.armies).filter((army) => army.owner === nation.id);
}

function provincesOf(state: GameState, nation: Nation): Province[] {
  return Object.values(state.provinces).filter((province) => province.owner === nation.id);
}

/**
 * Poder de un ejército: coste base ponderado de cada unidad por su fracción de vida. Se usa el
 * coste sin tecnologías: abaratar la producción no debe bajar el poder.
 */
export function armyPower(state: GameState, army: Army): number {
  const techs = techsOf(state, army.owner);
  return army.units.reduce(
    (sum, unit) =>
      sum +
      (weightedValue(unitCost([], unit.type)) * unit.strength) / unitStats(techs, unit.type).hp,
    0,
  );
}

/** Producción potencial por tick de la nación, ponderada. */
function productionValue(state: GameState, nation: Nation): number {
  return provincesOf(state, nation).reduce(
    (sum, province) => sum + weightedValue(provinceProduction(province, nation)),
    0,
  );
}

export function computeBaseline(state: GameState, nation: Nation): Baseline {
  const provinces = provincesOf(state, nation);
  return {
    armyPower: armiesOf(state, nation).reduce((sum, army) => sum + armyPower(state, army), 0),
    provinces: provinces.length,
    population: provinces.reduce((sum, province) => sum + province.population, 0),
    production: productionValue(state, nation),
  };
}

/** Media de un valor de los ejércitos ponderada por su fuerza; 0 si no tiene ejércitos. */
function armyAverage(state: GameState, nation: Nation, value: (army: Army) => number): number {
  return weightedMean(armiesOf(state, nation).map((army) => [value(army), totalStrength(army)]));
}

// ---------------------------------------------------------------- celdas

/** Poder de los ejércitos respecto al inicial y control (combates ganados frente a perdidos). */
function militaryStrength(state: GameState, nation: Nation): number {
  const power = armiesOf(state, nation).reduce((sum, army) => sum + armyPower(state, army), 0);
  const { combatsWon, combatsLost } = nation.warStats;
  const control = (100 * (combatsWon + 1)) / (combatsWon + combatsLost + 2);
  const weights = SCORING.cells.military;
  return weightedMean([
    [versusBaseline(power, nation.baseline.armyPower), weights.power],
    [control, weights.control],
  ]);
}

function militarySocial(state: GameState, nation: Nation): number {
  return armyAverage(state, nation, (army) => army.morale);
}

function militarySupply(state: GameState, nation: Nation): number {
  return armyAverage(state, nation, (army) => army.supply);
}

/** Provincias y población respecto a las iniciales. */
function territorialStrength(state: GameState, nation: Nation): number {
  const provinces = provincesOf(state, nation);
  const population = provinces.reduce((sum, province) => sum + province.population, 0);
  const weights = SCORING.cells.territorial;
  return weightedMean([
    [versusBaseline(provinces.length, nation.baseline.provinces), weights.provinces],
    [versusBaseline(population, nation.baseline.population), weights.population],
  ]);
}

/** Estabilidad y apoyo medios, ponderados por población. */
function territorialSocial(state: GameState, nation: Nation): number {
  const weights = SCORING.cells.territorialSocial;
  return weightedMean(
    provincesOf(state, nation).map((province) => [
      (province.stability * weights.stability + province.support * weights.support) /
        (weights.stability + weights.support),
      Math.max(province.population, 1),
    ]),
  );
}

/** Proporción de sus provincias alcanzadas por la red de suministro (supply.ts). */
function territorialSupply(state: GameState, nation: Nation, network: SupplyNetwork): number {
  const provinces = provincesOf(state, nation);
  if (provinces.length === 0) return 0;
  return (
    (100 * provinces.filter((province) => network.nodes[province.id]).length) / provinces.length
  );
}

/** Balance del último tick frente a sus ingresos, y capacidad productiva respecto a la inicial. */
function economicStrength(state: GameState, nation: Nation): number {
  const income = weightedValue(nation.economy.income);
  const balance = weightedValue(nation.economy.balance);
  const ratio = income > 0 ? balance / income : balance < 0 ? -1 : 0;
  const balanceScore = 50 + 50 * Math.min(1, Math.max(-1, ratio));
  const weights = SCORING.cells.economic;
  return weightedMean([
    [balanceScore, weights.balance],
    [versusBaseline(productionValue(state, nation), nation.baseline.production), weights.capacity],
  ]);
}

/** Escasez: cada recurso a 0 resta un quinto; cada uno cerca de 0 (menos de un día de gastos), medio. */
function economicSocial(_state: GameState, nation: Nation): number {
  const penalty = RESOURCES.reduce((sum, resource) => {
    const stock = nation.resources[resource];
    if (stock <= 0) return sum + 1;
    const daily = nation.economy.expenses[resource] * SCORING.ticksPerDay * SCORING.scarcityDays;
    return sum + (stock < daily ? 0.5 : 0);
  }, 0);
  return 100 * (1 - penalty / RESOURCES.length);
}

/**
 * Acceso a cada recurso: producción propia frente a consumo, de media, multiplicada por la parte
 * de su producción que sale de provincias alcanzadas por la red de suministro.
 */
function economicSupply(state: GameState, nation: Nation, network: SupplyNetwork): number {
  const { income, expenses } = nation.economy;
  const coverage = RESOURCES.map((resource) =>
    expenses[resource] > 0 ? Math.min(1, income[resource] / expenses[resource]) : 1,
  );
  let total = 0;
  let connected = 0;
  for (const province of provincesOf(state, nation)) {
    const value = weightedValue(provinceProduction(province, nation));
    total += value;
    if (network.nodes[province.id]) connected += value;
  }
  const share = total > 0 ? connected / total : 0;
  return (100 * share * coverage.reduce((sum, value) => sum + value, 0)) / coverage.length;
}

/** Número de aliados y peso de la coalición (sus provincias sobre las de todas las naciones vivas). */
function geopoliticalStrength(state: GameState, nation: Nation): number {
  const coalition = alliesOf(state, nation.id);
  const owned = Object.values(state.provinces).filter((province) => {
    const owner = province.owner === null ? undefined : state.nations[province.owner];
    return owner !== undefined && owner.eliminatedAt === null;
  });
  const coalitionProvinces = owned.filter(
    (province) => province.owner !== null && coalition.includes(province.owner),
  ).length;
  const weights = SCORING.cells.geopolitical;
  return weightedMean([
    [100 * Math.min(1, (coalition.length - 1) / SCORING.targetAllies), weights.allies],
    [owned.length > 0 ? (100 * coalitionProvinces) / owned.length : 0, weights.coalitionWeight],
  ]);
}

function geopoliticalSocial(_state: GameState, nation: Nation): number {
  return nation.reputation;
}

/** Ayuda enviada y recibida en la ventana, ponderada. */
function geopoliticalSupply(_state: GameState, nation: Nation): number {
  const total = [...nation.aid.sent, ...nation.aid.received].reduce(
    (sum, record) => sum + weightedValue(record.resources),
    0,
  );
  return 100 * Math.min(1, total / SCORING.aidReference);
}

/** `network`: la red de suministro del grupo de la nación (la usan las celdas de suministro). */
type Cell = (state: GameState, nation: Nation, network: SupplyNetwork) => number;

const CELLS: Record<Aspect, Record<Dimension, Cell>> = {
  military: { strength: militaryStrength, social: militarySocial, supply: militarySupply },
  territorial: {
    strength: territorialStrength,
    social: territorialSocial,
    supply: territorialSupply,
  },
  economic: { strength: economicStrength, social: economicSocial, supply: economicSupply },
  geopolitical: {
    strength: geopoliticalStrength,
    social: geopoliticalSocial,
    supply: geopoliticalSupply,
  },
};

// ---------------------------------------------------------------- puntuación

/**
 * Puntuación relativa: cada aspecto frente a lo que se esperaba de la nación, con los pesos de
 * los aspectos. 100 = cumple sus expectativas.
 */
export function relativeScore(
  aspects: Record<Aspect, number>,
  expectations: Record<Aspect, number>,
): number {
  return (
    100 *
    weightedMean(
      ASPECTS.map((aspect) => [
        aspects[aspect] / Math.max(1, expectations[aspect]),
        SCORING.aspects[aspect],
      ]),
    )
  );
}

/**
 * `networkOf`: para recalcular varias naciones a la vez, pasa la misma caché (una red por grupo
 * de aliados en lugar de una por nación).
 */
export function computeIndicators(
  state: GameState,
  nation: Nation,
  networkOf = createNetworkCache(state).networkOf,
): Indicators {
  const network = networkOf(nation.id);
  const matrix = {} as Matrix;
  const aspects = {} as Record<Aspect, number>;
  for (const aspect of ASPECTS) {
    const row = {} as Record<Dimension, number>;
    for (const dimension of DIMENSIONS)
      row[dimension] = clamp100(CELLS[aspect][dimension](state, nation, network));
    matrix[aspect] = row;
    aspects[aspect] = weightedMean(
      DIMENSIONS.map((dimension) => [row[dimension], SCORING.dimensions[aspect][dimension]]),
    );
  }
  const total = weightedMean(ASPECTS.map((aspect) => [aspects[aspect], SCORING.aspects[aspect]]));
  return { matrix, aspects, total, relative: relativeScore(aspects, nation.expectations) };
}
