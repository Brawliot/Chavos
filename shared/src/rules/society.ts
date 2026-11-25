import { SOCIETY } from '../data/society';
import type { GameState, NationId, Province } from '../types';

function clamp100(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function provincesOf(state: GameState, nationId: NationId): Province[] {
  return Object.values(state.provinces).filter((province) => province.owner === nationId);
}

/** 10. Sin comida, el apoyo baja en todas las provincias de la nación. */
export function applyFoodShortage(state: GameState): void {
  for (const nation of Object.values(state.nations)) {
    if (nation.eliminatedAt !== null || nation.resources.food > 0) continue;
    for (const province of provincesOf(state, nation.id)) {
      province.support = clamp100(province.support - SOCIETY.foodShortageSupportLossPerTick);
    }
  }
}

/**
 * 11. Cansancio de guerra: las bajas en combate del tick bajan el apoyo en todas las provincias de
 * la nación y las victorias lo suben. Vacía lo pendiente que anotó el combate.
 */
export function applyWarWeariness(state: GameState): void {
  for (const nation of Object.values(state.nations)) {
    const stats = nation.warStats;
    const change =
      stats.pendingVictories * SOCIETY.supportGainPerVictory -
      stats.pendingHpLost * SOCIETY.supportLossPerHpLost;
    stats.pendingHpLost = 0;
    stats.pendingVictories = 0;
    if (change === 0) continue;
    for (const province of provincesOf(state, nation.id)) {
      province.support = clamp100(province.support + change);
    }
  }
}

/** 12. Estabilidad y apoyo se recuperan despacio, hasta 100. */
export function recoverSociety(state: GameState): void {
  for (const province of Object.values(state.provinces)) {
    if (province.owner === null) continue;
    province.stability = clamp100(province.stability + SOCIETY.stabilityRecoveryPerTick);
    province.support = clamp100(province.support + SOCIETY.supportRecoveryPerTick);
  }
}
