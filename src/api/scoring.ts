// Reglas de puntuación del día. Las mismas que day_scores() en el SQL:
// cuenta la mejor partida de cada uno (más o menos, según el juego)
// y se ganan 10 gemas por jugar + 10 por cada amigo superado (los empates no cuentan).

import type { DayResult } from './types';

export const GEMS_FOR_PLAYING = 10;
export const GEMS_PER_FRIEND_BEATEN = 10;

export interface AttemptRow {
  userId: string;
  practice: boolean;
  points: number | null; // null: empezada y sin terminar
}

export function dayScores(attempts: AttemptRow[], lowerIsBetter: boolean): DayResult[] {
  const byUser = new Map<string, { best: number | null; n: number }>();
  for (const a of attempts) {
    if (a.practice) continue;
    const cur = byUser.get(a.userId) ?? { best: null, n: 0 };
    cur.n++;
    if (a.points !== null) {
      if (cur.best === null) cur.best = a.points;
      else cur.best = lowerIsBetter ? Math.min(cur.best, a.points) : Math.max(cur.best, a.points);
    }
    byUser.set(a.userId, cur);
  }
  const scored = [...byUser.entries()]
    .filter(([, v]) => v.best !== null)
    .map(([userId, v]) => ({ userId, points: v.best as number, attempts: v.n }));
  const beats = (a: number, b: number) => (lowerIsBetter ? a < b : a > b);
  return scored
    .map((s) => ({
      ...s,
      gems: GEMS_FOR_PLAYING + GEMS_PER_FRIEND_BEATEN * scored.filter((o) => beats(s.points, o.points)).length,
    }))
    .sort((a, b) => (lowerIsBetter ? a.points - b.points : b.points - a.points));
}

/** Puesto por gemas: 1 + cuántos tienen más. Empates comparten puesto. */
export function rankByGems<T extends { gems: number }>(list: T[]): (T & { rank: number })[] {
  return list
    .map((m) => ({ ...m, rank: 1 + list.filter((o) => o.gems > m.gems).length }))
    .sort((a, b) => a.rank - b.rank);
}
