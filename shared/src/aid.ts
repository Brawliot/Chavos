import { AID } from './data/society';
import { RESOURCES } from './data/rules';
import { canAfford } from './economy';
import { isAllied } from './relations';
import type { GameEvent, GameState, NationId, Resources, ValidationResult } from './types';
import { OK, fail } from './validation';
import { getNation } from './world';

/** Valida un envío de recursos: a una nación aliada viva, cantidades positivas y que alcancen. */
export function validateSendResources(
  state: GameState,
  nationId: NationId,
  target: unknown,
  resources: unknown,
): ValidationResult {
  if (typeof target !== 'string' || !Object.hasOwn(state.nations, target)) {
    return fail('Nación desconocida');
  }
  if (target === nationId) return fail('No puedes enviarte recursos a ti mismo');
  if (getNation(state, target).eliminatedAt !== null) return fail('Esa nación ha sido eliminada');
  if (!isAllied(state, nationId, target)) return fail('Solo se envían recursos a aliados');
  if (typeof resources !== 'object' || resources === null || Array.isArray(resources)) {
    return fail('Recursos inválidos');
  }
  const entries = Object.entries(resources);
  const valid = entries.every(
    ([resource, amount]) =>
      (RESOURCES as readonly string[]).includes(resource) &&
      typeof amount === 'number' &&
      Number.isFinite(amount) &&
      amount > 0,
  );
  if (entries.length === 0 || !valid) return fail('Recursos inválidos');
  return canAfford(getNation(state, nationId).resources, resources as Partial<Resources>)
    ? OK
    : fail('Recursos insuficientes');
}

/** Cobra el envío ya validado, lo pone en camino y lo anota como enviado. */
export function sendResources(
  state: GameState,
  from: NationId,
  to: NationId,
  resources: Partial<Resources>,
  events: GameEvent[],
): void {
  const sender = getNation(state, from);
  for (const resource of RESOURCES) sender.resources[resource] -= resources[resource] ?? 0;
  const shipment = {
    id: `s${state.nextId++}`,
    from,
    to,
    resources: { ...resources },
    arrivesAt: state.tick + AID.deliveryTicks,
  };
  state.shipments.push(shipment);
  sender.aid.sent.push({ tick: state.tick, nationId: to, resources: shipment.resources });
  events.push({
    type: 'resourcesSent',
    tick: state.tick,
    shipmentId: shipment.id,
    from,
    to,
    resources: shipment.resources,
  });
}
