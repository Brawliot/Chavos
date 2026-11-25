import { queueAction, validateQueueAction } from './actions/queues';
import { canonicalize } from './canonical';
import { createArmy } from './armies';
import { DIPLOMACY } from './data/diplomacy';
import { initialRelations } from './diplomacy';
import { emptyEconomy } from './economy';
import { ENDGAME } from './data/scoring';
import { SOCIETY } from './data/society';
import { computeBaseline, computeIndicators } from './indicators';
import { updateIntelMemory } from './rules/intel';
import { createNetworkCache, depotFor } from './supply';
import { recordDay } from './rules/scoring';
import type { GameConfig, GameState, Matrix, Scenario } from './types';
import { getProvince } from './world';

export { createArmy };

/**
 * Crea la partida. `config` es la configuración de la partida (no del escenario); por defecto,
 * ENDGAME.defaultMaxTick.
 */
export function createGame(
  scenario: Scenario,
  seed: number,
  config: Partial<GameConfig> = {},
): GameState {
  const { nations, provinces, connections, seaRoutes, armies, actions } = structuredClone(scenario);
  const state: GameState = {
    tick: 0,
    rng: seed >>> 0,
    nations: {},
    provinces: {},
    armies: {},
    nextId: 1,
    diplomacy: {
      relations: initialRelations(nations),
      armistices: {},
      armisticeEnded: {},
      proposals: {},
    },
    config: { maxTick: config.maxTick ?? ENDGAME.defaultMaxTick },
    shipments: [],
    result: null,
  };

  for (const nation of nations) {
    state.nations[nation.id] = {
      ...nation,
      playable: nation.playable ?? true,
      queues: { research: [], intel: [], provinces: {} },
      economy: emptyEconomy(),
      reputation: DIPLOMACY.initialReputation,
      eliminatedAt: null,
      baseline: { armyPower: 0, provinces: 0, population: 0, production: 0 },
      warStats: { combatsWon: 0, combatsLost: 0, hpLost: 0, pendingHpLost: 0, pendingVictories: 0 },
      aid: { sent: [], received: [] },
      indicators: {
        matrix: {} as Matrix,
        aspects: { military: 0, territorial: 0, economic: 0, geopolitical: 0 },
        total: 0,
        relative: 0,
      },
      history: [],
      intel: { provinces: {}, armies: {} },
      intelReports: [],
    };
  }
  for (const province of provinces) {
    state.provinces[province.id] = {
      ...province,
      neighbors: [],
      seaRoutes: [],
      // Los depósitos del escenario empiezan llenos.
      depot: depotFor(province.buildings, 'full'),
      combat: null,
      capture: null,
      stability: SOCIETY.initialStability,
      support: SOCIETY.initialSupport,
    };
  }
  for (const [a, b, distanceKm] of connections) {
    getProvince(state, a).neighbors.push({ id: b, distanceKm });
    getProvince(state, b).neighbors.push({ id: a, distanceKm });
  }
  for (const [a, b, distanceKm] of seaRoutes) {
    getProvince(state, a).seaRoutes.push({ id: b, distanceKm });
    getProvince(state, b).seaRoutes.push({ id: a, distanceKm });
  }
  for (const army of armies) {
    state.armies[army.id] = createArmy(army.id, army.owner, army.province, army.units);
  }
  for (const { nationId, order } of actions) {
    const result = validateQueueAction(state, nationId, order);
    if (!result.ok) throw new Error(`Acción inicial inválida (${nationId}): ${result.reason}`);
    queueAction(state, nationId, order, false);
  }
  canonicalize(state);
  // Referencias iniciales e indicadores del día 0.
  for (const nation of Object.values(state.nations)) {
    nation.baseline = computeBaseline(state, nation);
  }
  const { networkOf } = createNetworkCache(state);
  for (const nation of Object.values(state.nations)) {
    nation.indicators = computeIndicators(state, nation, networkOf);
    recordDay(state, nation);
  }
  updateIntelMemory(state);
  return state;
}
