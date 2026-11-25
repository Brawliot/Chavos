import { ENDGAME } from './data/scoring';
import { computeIndicators } from './indicators';
import { atWar, isAllied } from './relations';
import { createNetworkCache } from './supply';
import type { GameEvent, GameResult, GameState, NationId } from './types';

function aliveNations(state: GameState): NationId[] {
  return Object.values(state.nations)
    .filter((nation) => nation.eliminatedAt === null)
    .map((nation) => nation.id)
    .sort();
}

/** Coaliciones: grupos de naciones vivas conectadas por alianzas. Ordenadas por su primer id. */
export function coalitions(state: GameState): NationId[][] {
  const alive = aliveNations(state);
  const seen = new Set<NationId>();
  const groups: NationId[][] = [];
  for (const start of alive) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (const current of group) {
      for (const other of alive) {
        if (seen.has(other) || !isAllied(state, current, other)) continue;
        seen.add(other);
        group.push(other);
      }
    }
    groups.push(group.sort());
  }
  return groups;
}

/**
 * 7. Una nación sin provincias queda eliminada: sus ejércitos se rinden, sus colas, envíos y
 * propuestas se cancelan, y deja de contar como aliada y en las votaciones.
 */
export function eliminateNations(state: GameState, events: GameEvent[]): void {
  const owners = new Set(Object.values(state.provinces).map((province) => province.owner));
  for (const nation of Object.values(state.nations)) {
    if (nation.eliminatedAt !== null || owners.has(nation.id)) continue;
    nation.eliminatedAt = state.tick;
    for (const army of Object.values(state.armies)) {
      if (army.owner !== nation.id) continue;
      delete state.armies[army.id];
      events.push({
        type: 'armySurrendered',
        tick: state.tick,
        armyId: army.id,
        nationId: nation.id,
        provinceId: army.province,
      });
    }
    nation.queues = { research: [], intel: [], provinces: {} };
    state.shipments = state.shipments.filter((s) => s.from !== nation.id && s.to !== nation.id);
    for (const proposal of Object.values(state.diplomacy.proposals)) {
      const involved =
        proposal.from === nation.id ||
        (proposal.treaty !== 'switchSide' && proposal.to === nation.id);
      if (involved) {
        delete state.diplomacy.proposals[proposal.id];
      } else if (proposal.treaty === 'switchSide') {
        proposal.accepted = proposal.accepted.filter((id) => id !== nation.id);
        proposal.rejected = proposal.rejected.filter((id) => id !== nation.id);
      }
    }
    events.push({ type: 'nationEliminated', tick: state.tick, nationId: nation.id });
  }
}

/** Hay alguna guerra activa entre naciones vivas. */
function anyWar(state: GameState): boolean {
  const alive = aliveNations(state);
  return alive.some((a) => alive.some((b) => atWar(state, a, b)));
}

/** Coalición que controla al menos ENDGAME.capitalsToWin capitales de otras naciones, o null. */
function capitalVictory(state: GameState, groups: NationId[][]): NationId[] | null {
  for (const group of groups) {
    const held = Object.values(state.nations)
      .filter((nation) => !group.includes(nation.id))
      .flatMap((nation) => nation.capitals)
      .filter((capital) => {
        const owner = state.provinces[capital]?.owner;
        return owner !== null && owner !== undefined && group.includes(owner);
      }).length;
    if (held >= ENDGAME.capitalsToWin) return group;
  }
  return null;
}

function buildResult(
  state: GameState,
  reason: GameResult['reason'],
  groups: NationId[][],
  forcedWinners: NationId[] | null,
): GameResult {
  const relative = (id: NationId): number => state.nations[id]?.indicators.relative ?? 0;
  const scored = groups.map((nations) => ({
    nations,
    score: nations.reduce((sum, id) => sum + relative(id), 0) / nations.length,
  }));
  const best = scored.reduce<(typeof scored)[number] | null>(
    (top, group) => (top === null || group.score > top.score ? group : top),
    null,
  );
  const winners = forcedWinners ?? best?.nations ?? [];
  const byScore = (a: NationId, b: NationId) => relative(b) - relative(a) || (a < b ? -1 : 1);
  const playable = (id: NationId) => state.nations[id]?.playable === true;
  const alive = aliveNations(state).filter(playable).sort(byScore);
  const eliminated = Object.values(state.nations)
    .filter((nation) => nation.playable && nation.eliminatedAt !== null)
    .sort((a, b) => (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0) || (a.id < b.id ? -1 : 1))
    .map((nation) => nation.id);
  return {
    tick: state.tick,
    reason,
    coalitions: scored,
    winners,
    best: winners.filter(playable).sort(byScore)[0] ?? null,
    ranking: [...alive, ...eliminated].map((nationId) => ({
      nationId,
      relative: relative(nationId),
      total: state.nations[nationId]?.indicators.total ?? 0,
      eliminated: !alive.includes(nationId),
    })),
  };
}

/**
 * 20. Fin de partida: por tiempo (config.maxTick) o por victoria anticipada (una coalición
 * controla ENDGAME.capitalsToWin capitales ajenas, o todas las naciones vivas están aliadas y no
 * hay ninguna guerra activa). Al
 * terminar se recalculan los indicadores y se guarda el resultado; la partida queda cerrada.
 *
 * Gana la coalición que consigue la victoria por capitales; en los demás casos, la de mayor
 * puntuación relativa media. Dentro de ella, el mejor jugador es el de mayor puntuación relativa.
 */
export function checkGameEnd(state: GameState, events: GameEvent[]): void {
  if (state.result) return;
  const groups = coalitions(state);
  const conquerors = capitalVictory(state, groups);
  const reason: GameResult['reason'] | null =
    state.tick >= state.config.maxTick
      ? 'time'
      : conquerors
        ? 'capitals'
        : groups.length <= 1 && !anyWar(state)
          ? 'allAllied'
          : null;
  if (!reason) return;

  const { networkOf } = createNetworkCache(state);
  for (const nation of Object.values(state.nations)) {
    if (nation.eliminatedAt === null)
      nation.indicators = computeIndicators(state, nation, networkOf);
  }
  state.result = buildResult(state, reason, groups, reason === 'capitals' ? conquerors : null);
  events.push({ type: 'gameEnded', tick: state.tick, result: state.result });
}
