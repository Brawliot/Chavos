import { SCORING } from '../data/scoring';
import { computeIndicators } from '../indicators';
import { createNetworkCache } from '../supply';
import type { GameState, Nation } from '../types';

/** Añade el registro del día con la matriz y la puntuación actuales. */
export function recordDay(state: GameState, nation: Nation): void {
  const { matrix, total, relative } = nation.indicators;
  nation.history.push({
    day: Math.floor(state.tick / SCORING.ticksPerDay),
    matrix: structuredClone(matrix),
    total,
    relative,
  });
}

/**
 * 19. Cada SCORING.intervalTicks ticks se recalculan los indicadores de las naciones vivas (las
 * eliminadas conservan los últimos), y cada día se guarda un registro en su histórico.
 */
export function updateIndicators(state: GameState): void {
  const recalculate = state.tick % SCORING.intervalTicks === 0;
  const newDay = state.tick % SCORING.ticksPerDay === 0;
  if (!recalculate && !newDay) return;
  const { networkOf } = createNetworkCache(state);
  for (const nation of Object.values(state.nations)) {
    if (nation.eliminatedAt !== null) continue;
    if (recalculate) nation.indicators = computeIndicators(state, nation, networkOf);
    if (newDay) recordDay(state, nation);
  }
}
