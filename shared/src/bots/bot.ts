import type { Order } from '../types';
import type { GameView } from '../view';
import { createShares, ownNation, seededRandom, type BotContext } from './context';
import { diplomacy, sendAid } from './diplomacy';
import { build, recruit, research } from './economy';
import { spy } from './intel';
import { military } from './military';
import { createMemory, rememberOrders, updateMemory, type BotMemory } from './memory';
import type { BotParams } from './params';
import { analyze } from './situation';

/**
 * Decisión de un bot. Recibe solo la vista de su nación (lo mismo que recibe un jugador) y
 * devuelve sus órdenes, todas válidas para el servidor si se aplican en ese orden y antes de que
 * avance la partida. Es determinista: misma vista, parámetros y memoria, mismas
 * órdenes. `memory` se actualiza: la guarda quien lleva al bot y la pasa en la siguiente decisión.
 *
 * Orden de las decisiones: diplomacia (puede cambiar relaciones), militar, investigación,
 * economía, reclutamiento, espionaje y ayuda a aliados.
 */
export function decide(
  view: GameView,
  params: BotParams,
  seed = 0,
  memory: BotMemory = createMemory(),
): Order[] {
  if (view.result !== null) return [];
  const nation = ownNation(view);
  if (nation.eliminatedAt !== null) return [];
  const ctx: BotContext = {
    view,
    me: view.nationId,
    nation,
    params,
    random: seededRandom(`${seed}:${view.nationId}:${view.tick}`),
    orders: [],
    budget: { ...nation.resources },
    shares: createShares(nation, params),
    queued: new Map(),
    queuedBuildings: new Map(),
    busy: new Set(),
    gone: new Set(),
    moves: new Map(),
    relationsChanged: false,
    memory,
  };
  updateMemory(memory, view, params.proposalCooldownTicks);
  const situation = analyze(view, params);
  diplomacy(ctx, situation);
  military(ctx, situation);
  research(ctx);
  build(ctx, situation);
  recruit(ctx, situation);
  spy(ctx);
  sendAid(ctx);
  rememberOrders(memory, ctx.orders);
  return ctx.orders;
}

/**
 * Si la nación decide en este tick. Cada nación tiene su desfase (su posición en la lista), así
 * que no deciden todas a la vez, como jugadores reales.
 */
export function thinksAt(tick: number, index: number, params: BotParams): boolean {
  return (tick + index) % params.thinkEveryTicks === 0;
}
