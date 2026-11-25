import { ACTION_HANDLERS, type ActionHandler } from '../actions/handlers';
import { dropEmptyQueue } from '../actions/queues';
import type { Action, ActionOf, ActionType, GameEvent, GameState } from '../types';
import { getProvince } from '../world';

/**
 * 13. Las colas de provincias que ya no son de la nación (conquista u otro cambio de dueño)
 * se pierden sin devolución.
 */
export function cancelLostQueues(state: GameState, events: GameEvent[]): void {
  for (const nation of Object.values(state.nations)) {
    for (const [provinceId, queue] of Object.entries(nation.queues.provinces)) {
      if (!queue || getProvince(state, provinceId).owner === nation.id) continue;
      delete nation.queues.provinces[provinceId];
      events.push({
        type: 'actionsCancelled',
        tick: state.tick,
        nationId: nation.id,
        provinceId,
        actionIds: queue.map((action) => action.id),
      });
    }
  }
}

/** 14. Avanza un tick la primera acción de cada cola; al terminar aplica su efecto. */
export function advanceActions(state: GameState, events: GameEvent[]): void {
  for (const nation of Object.values(state.nations)) {
    advanceQueue(state, nation.queues.research, events);
    advanceQueue(state, nation.queues.intel, events);
    for (const queue of Object.values(nation.queues.provinces)) {
      if (!queue) continue;
      const finished = advanceQueue(state, queue, events);
      if (finished) dropEmptyQueue(nation, finished.provinceId);
    }
  }
}

/** Devuelve la acción si ha terminado en este tick. */
function advanceQueue(state: GameState, queue: Action[], events: GameEvent[]): Action | null {
  const action = queue[0];
  if (!action) return null;
  action.remainingTicks--;
  if (action.remainingTicks > 0) return null;
  queue.shift();
  events.push({
    type: 'actionCompleted',
    tick: state.tick,
    actionId: action.id,
    nationId: action.nationId,
    actionType: action.type,
    provinceId: action.provinceId,
  });
  completeAction(state, action, events);
  return action;
}

function completeAction<K extends ActionType>(
  state: GameState,
  action: ActionOf<K>,
  events: GameEvent[],
): void {
  const handler: ActionHandler<K> = ACTION_HANDLERS[action.type];
  handler.complete(state, action, events);
}
