import { ACTION_TYPES } from '../data/actions';
import { RESOURCES, RULES } from '../data/rules';
import { canAfford } from '../economy';
import type {
  Action,
  ActionId,
  ActionOf,
  ActionType,
  GameState,
  Nation,
  NationId,
  ProvinceId,
  QueueActionOrder,
  QueueActionOrderOf,
  Resources,
  ValidationResult,
} from '../types';
import { OK, fail } from '../validation';
import { getNation } from '../world';
import { ACTION_HANDLERS, type ActionHandler } from './handlers';
import { unmetRequirement } from './requirements';

export { unmetRequirement };

/** La cola de un tipo de acción: la global que indica su definición o la de su provincia. */
export function queueOf(nation: Nation, type: ActionType, provinceId: ProvinceId | null): Action[] {
  const queue = ACTION_TYPES[type].queue;
  if (queue !== 'province') return nation.queues[queue];
  if (provinceId === null) throw new Error(`La acción ${type} necesita provincia`);
  return (nation.queues.provinces[provinceId] ??= []);
}

/** Quita la cola de una provincia si se ha quedado vacía (para no guardar colas vacías). */
export function dropEmptyQueue(nation: Nation, provinceId: ProvinceId | null): void {
  if (provinceId !== null && nation.queues.provinces[provinceId]?.length === 0) {
    delete nation.queues.provinces[provinceId];
  }
}

export function findAction(
  nation: Nation,
  actionId: ActionId,
): { queue: Action[]; index: number } | null {
  const queues = [
    nation.queues.research,
    nation.queues.intel,
    ...Object.values(nation.queues.provinces),
  ];
  for (const queue of queues) {
    const index = queue?.findIndex((action) => action.id === actionId) ?? -1;
    if (queue && index >= 0) return { queue, index };
  }
  return null;
}

/** Provincia de la acción: la de la orden si el tipo va en cola de provincia; si no, null. */
function targetProvince(order: QueueActionOrder): ProvinceId | null {
  return ACTION_TYPES[order.actionType].queue === 'province' ? (order.provinceId ?? null) : null;
}

/** Coste y duración: los calcula el manejador si dependen de los datos; si no, ACTION_TYPES. */
function costAndTicks<K extends ActionType>(
  state: GameState,
  nationId: NationId,
  provinceId: ProvinceId | null,
  order: QueueActionOrderOf<K>,
): { cost: Partial<Resources>; ticks: number } {
  const def = ACTION_TYPES[order.actionType];
  const handler: ActionHandler<K> = ACTION_HANDLERS[order.actionType];
  return {
    cost: handler.cost?.(state, nationId, provinceId, order.data) ?? def.cost ?? {},
    ticks: handler.ticks?.(state, nationId, provinceId, order.data) ?? def.ticks ?? 1,
  };
}

export function validateQueueAction(
  state: GameState,
  nationId: NationId,
  order: QueueActionOrder,
): ValidationResult {
  if (!Object.hasOwn(ACTION_TYPES, order.actionType)) return fail('Tipo de acción desconocido');
  const def = ACTION_TYPES[order.actionType];
  const nation = getNation(state, nationId);

  if (def.queue === 'province') {
    if (order.provinceId === undefined || !Object.hasOwn(state.provinces, order.provinceId)) {
      return fail('Provincia desconocida');
    }
    if (state.provinces[order.provinceId]?.owner !== nationId) {
      return fail('La provincia no es tuya');
    }
  } else if (order.provinceId !== undefined) {
    return fail('Esta acción no se hace en una provincia');
  }
  const provinceId = targetProvince(order);

  const queued =
    def.queue === 'province'
      ? provinceId === null
        ? undefined
        : nation.queues.provinces[provinceId]
      : nation.queues[def.queue];
  if ((queued?.length ?? 0) >= RULES.actionQueueLimit) return fail('La cola está llena');
  const requirement = unmetRequirement(state, nationId, provinceId, def.requires);
  if (requirement) return fail(requirement);
  const dataError = ACTION_HANDLERS[order.actionType].validateData(
    state,
    nationId,
    provinceId,
    order.data,
  );
  if (dataError) return fail(dataError);
  const { cost } = costAndTicks(state, nationId, provinceId, order);
  return canAfford(nation.resources, cost) ? OK : fail('Recursos insuficientes');
}

function createAction<K extends ActionType>(
  state: GameState,
  nationId: NationId,
  order: QueueActionOrderOf<K>,
  ticks: number,
  paid: Partial<Resources>,
): ActionOf<K> {
  return {
    id: `a${state.nextId++}`,
    nationId,
    type: order.actionType,
    provinceId:
      ACTION_TYPES[order.actionType].queue === 'province' ? (order.provinceId ?? null) : null,
    totalTicks: ticks,
    remainingTicks: ticks,
    paid,
    data: order.data,
  };
}

/**
 * Encola una acción ya validada. Si `pay` es false no cobra nada (acciones iniciales del
 * escenario, que se consideran pagadas).
 */
export function queueAction(
  state: GameState,
  nationId: NationId,
  order: QueueActionOrder,
  pay = true,
): void {
  const nation = getNation(state, nationId);
  // Antes de encolar: el coste de construir depende de lo que ya hay en la cola.
  const { cost, ticks } = costAndTicks(state, nationId, targetProvince(order), order);
  if (pay) {
    for (const resource of RESOURCES) nation.resources[resource] -= cost[resource] ?? 0;
  }
  // TypeScript no relaciona `actionType` con `data` dentro de una unión: createAction es
  // genérica y su resultado es una acción válida del mismo tipo que la orden.
  const action = createAction(state, nationId, order, ticks, pay ? { ...cost } : {}) as Action;
  queueOf(nation, action.type, action.provinceId).push(action);
}

/** Cancela una acción (en curso o en espera) y devuelve RULES.actionRefund de lo pagado. */
export function cancelAction(state: GameState, nationId: NationId, actionId: ActionId): void {
  const nation = getNation(state, nationId);
  const found = findAction(nation, actionId);
  if (!found) return;
  const [action] = found.queue.splice(found.index, 1);
  if (!action) return;
  for (const resource of RESOURCES) {
    nation.resources[resource] += (action.paid[resource] ?? 0) * RULES.actionRefund;
  }
  dropEmptyQueue(nation, action.provinceId);
}
