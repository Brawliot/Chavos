import type { NationId, Order, Side, Treaty } from '../types';
import type { GameView } from '../view';
import { alliedIn, armisticeIn, relationIn } from './context';

/**
 * Lo que un bot recuerda entre decisiones. Solo sale de sus vistas anteriores (nunca del estado):
 * sus propuestas pendientes y, de las que desaparecieron sin firmarse (rechazadas o caducadas),
 * hasta cuándo no repetirlas. Es un objeto plano: quien lleva al bot (servidor o simulador) lo
 * guarda y lo pasa en cada decisión.
 */
export interface BotMemory {
  /** Propuestas propias pendientes al terminar la última decisión (también las que hizo en ella). */
  pending: { treaty: Treaty; target: NationId | Side }[];
  /** Tick hasta el que no repite cada propuesta (clave `tratado|objetivo`). */
  blockedUntil: Record<string, number>;
}

export function createMemory(): BotMemory {
  return { pending: [], blockedUntil: {} };
}

function proposalKey(treaty: Treaty, target: NationId | Side): string {
  return `${treaty}|${target}`;
}

/** La propuesta se firmó: la relación es la que pedía. */
function signed(view: GameView, treaty: Treaty, target: string): boolean {
  const me = view.nationId;
  switch (treaty) {
    case 'peace':
      return relationIn(view, me, target) === 'peace' && !armisticeIn(view, me, target);
    case 'armistice':
      return armisticeIn(view, me, target);
    case 'alliance':
      return alliedIn(view, me, target);
    case 'switchSide':
      return view.nations[me]?.side === target;
  }
}

/**
 * Al empezar una decisión: las propuestas propias que ya no están y no se firmaron se bloquean
 * `cooldownTicks` ticks. Después se anotan las pendientes actuales.
 */
export function updateMemory(memory: BotMemory, view: GameView, cooldownTicks: number): void {
  const current = new Set(
    Object.values(view.diplomacy.proposals)
      .filter((p) => p.from === view.nationId)
      .map((p) => proposalKey(p.treaty, p.treaty === 'switchSide' ? p.side : p.to)),
  );
  for (const { treaty, target } of memory.pending) {
    const key = proposalKey(treaty, target);
    if (current.has(key) || signed(view, treaty, target)) continue;
    memory.blockedUntil[key] = view.tick + cooldownTicks;
  }
  for (const [key, until] of Object.entries(memory.blockedUntil)) {
    if (until <= view.tick) delete memory.blockedUntil[key];
  }
  memory.pending = [...current].map((key) => {
    const [treaty, target] = key.split('|') as [Treaty, string];
    return { treaty, target };
  });
}

/** Al terminar una decisión: anota las propuestas que acaba de hacer. */
export function rememberOrders(memory: BotMemory, orders: Order[]): void {
  for (const order of orders) {
    if (order.type !== 'proposeTreaty') continue;
    memory.pending.push({
      treaty: order.treaty,
      target: order.treaty === 'switchSide' ? order.side : order.target,
    });
  }
}

export function isBlocked(
  memory: BotMemory,
  view: GameView,
  treaty: Treaty,
  target: NationId | Side,
): boolean {
  return (memory.blockedUntil[proposalKey(treaty, target)] ?? -Infinity) > view.tick;
}
