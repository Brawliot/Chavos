export const GAME_NAME = 'JuegoChavales';

/** 1 tick = 1 hora de juego. */
export const HOURS_PER_TICK = 1;

export function gameDaysToTicks(days: number): number {
  return (days * 24) / HOURS_PER_TICK;
}

export type * from './types';
export { UNIT_TYPES, type UnitTypeDef } from './data/units';
export {
  FORMATIONS,
  POSTURES,
  RESOURCE_WEIGHTS,
  RESOURCES,
  RULES,
  SPECIAL_EFFECTS,
  TERRAIN,
} from './data/rules';
export { ACTION_TYPES, type ActionRequirement, type ActionTypeDef } from './data/actions';
export { TECHS, type TechDef, type TechEffect, type UnitStat } from './data/techs';
export { BUILDINGS, type BuildingDef, type BuildingLevel } from './data/buildings';
export { buildingCost, productionMultiplier, techsOf, unitCost, unitStats } from './techs';
export { createArmy, createGame } from './game';
export { applyOrders, runTick, simulate } from './simulate';
export { validateOrder } from './orders';
export { findRoute } from './route';
export { atWar, canEnter, isAllied, pairKey, relation } from './relations';
export { DIPLOMACY } from './data/diplomacy';
export { AID, SOCIETY } from './data/society';
export { ENDGAME, SCORING } from './data/scoring';
export { computeIndicators, relativeScore } from './indicators';
export { coalitions } from './endgame';
export { SUPPLY } from './data/supply';
export {
  computeSupply,
  supplyNetworkOf,
  createNetworkCache,
  type ArmySupply,
  type SupplyNetwork,
  type SupplyResult,
} from './supply';
export { INTEL, SPY_MISSIONS, type SpyMissionDef } from './data/intel';
export { missionChances, officeLevel } from './intel';
export {
  viewFor,
  visibleProvinces,
  type GameView,
  type NationView,
  type ArmyView,
  type ProvinceView,
  type SupplyView,
  type PublicScore,
} from './view';
export { TEST_SCENARIO } from './scenarios/test-scenario';
export {
  decide,
  thinksAt,
  playMatch,
  playTick,
  createRoster,
  createMemory,
  type BotRoster,
  type BotMemory,
  PERSONALITIES,
  type BotParams,
  type BudgetShare,
  type MatchObserver,
  type MatchSetup,
  type Personality,
} from './bots';
export { eventsFor, type EventOf } from './events';
export * from './protocol';
