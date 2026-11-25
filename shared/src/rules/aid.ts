import { AID } from '../data/society';
import { RESOURCES } from '../data/rules';
import { isAllied } from '../relations';
import type { GameEvent, GameState } from '../types';

/**
 * 15. Llegan los envíos de recursos: si siguen siendo aliados y el destino sigue vivo, se suman a
 * sus recursos y se anotan como recibidos; si no, se pierden. Después se olvida la ayuda más
 * antigua que AID.historyTicks.
 */
export function deliverShipments(state: GameState, events: GameEvent[]): void {
  const pending = [];
  for (const shipment of state.shipments) {
    if (shipment.arrivesAt > state.tick) {
      pending.push(shipment);
      continue;
    }
    const receiver = state.nations[shipment.to];
    const delivered =
      receiver !== undefined &&
      receiver.eliminatedAt === null &&
      isAllied(state, shipment.from, shipment.to);
    if (receiver && delivered) {
      for (const resource of RESOURCES) {
        receiver.resources[resource] += shipment.resources[resource] ?? 0;
      }
      receiver.aid.received.push({
        tick: state.tick,
        nationId: shipment.from,
        resources: shipment.resources,
      });
    }
    events.push({
      type: delivered ? 'resourcesDelivered' : 'shipmentLost',
      tick: state.tick,
      shipmentId: shipment.id,
      from: shipment.from,
      to: shipment.to,
      resources: shipment.resources,
    });
  }
  state.shipments = pending;

  const oldest = state.tick - AID.historyTicks;
  for (const nation of Object.values(state.nations)) {
    nation.aid.sent = nation.aid.sent.filter((record) => record.tick > oldest);
    nation.aid.received = nation.aid.received.filter((record) => record.tick > oldest);
  }
}
