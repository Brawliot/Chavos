import { canonicalize } from './canonical';
import { checkGameEnd, eliminateNations } from './endgame';
import { applyOrder, validateOrder } from './orders';
import { deliverShipments } from './rules/aid';
import { updateIntelMemory } from './rules/intel';
import { updateIndicators } from './rules/scoring';
import { applyFoodShortage, applyWarWeariness, recoverSociety } from './rules/society';
import { advanceActions, cancelLostQueues } from './rules/actions';
import { expireTreaties, recoverReputation } from './rules/diplomacy';
import { markCombats, resolveCombat } from './rules/combat';
import { resolveConquest } from './rules/conquest';
import { consumeResources, payBuildingUpkeep } from './rules/consumption';
import { moveArmies } from './rules/movement';
import { produce } from './rules/production';
import { updateSupply } from './rules/supply';
import type { GameEvent, GameState, NationOrder } from './types';

/**
 * Aplica las órdenes (las inválidas se descartan con un evento) y avanza `ticks` ticks.
 * No muta `input`: trabaja sobre una copia. Con la partida terminada (`state.result`) no avanza
 * y rechaza todas las órdenes.
 */
export function simulate(
  input: GameState,
  orders: NationOrder[],
  ticks: number,
): { state: GameState; events: GameEvent[] } {
  const state = structuredClone(input);
  const events: GameEvent[] = [];
  applyOrders(state, orders, events);
  for (let i = 0; i < ticks && state.result === null; i++) runTick(state, events);
  return { state, events };
}

/**
 * Valida y aplica las órdenes sobre `state`, que se modifica (simulate trabaja sobre su copia).
 * Como runTick, empieza ordenando el estado por id.
 * Las inválidas se descartan con un evento orderRejected.
 */
export function applyOrders(state: GameState, orders: NationOrder[], events: GameEvent[]): void {
  canonicalize(state);
  for (const { nationId, order } of orders) {
    const result = validateOrder(state, nationId, order);
    if (result.ok) applyOrder(state, nationId, order, events);
    else
      events.push({
        type: 'orderRejected',
        tick: state.tick,
        nationId,
        order,
        reason: result.reason,
      });
  }
}

/**
 * Orden completo del tick:
 * 1. produce: empieza el balance del tick y se suma la producción de las provincias.
 * 2. markCombats: marca los combates nuevos y sortea su fortuna (antes del suministro, para
 *    que nadie recupere moral en su primer tick de combate).
 * 3. updateSupply: suministro, moral fuera de combate y desgaste.
 * 4. moveArmies: retiradas, atrincheramiento y movimiento.
 * 5. resolveCombat: daño, moral, retiradas, rendiciones y fin de combate.
 * 6. resolveConquest: ocupación de provincias (la conquistada empieza inestable).
 * 7. eliminateNations: las naciones sin provincias quedan eliminadas.
 * 8. consumeResources: mantenimiento de los ejércitos.
 * 9. payBuildingUpkeep: mantenimiento de los edificios.
 * 10. applyFoodShortage: sin comida baja el apoyo.
 * 11. applyWarWeariness: bajas y victorias del tick cambian el apoyo.
 * 12. recoverSociety: estabilidad y apoyo se recuperan despacio.
 * 13. cancelLostQueues: se pierden las colas de las provincias que han cambiado de dueño.
 * 14. advanceActions: avanzan las colas y se aplican las acciones terminadas.
 * 15. deliverShipments: llegan los envíos de recursos entre aliados.
 * 16. expireTreaties: caducan las propuestas y terminan los armisticios (vuelta a la guerra).
 * 17. recoverReputation: la reputación se recupera poco a poco.
 * 18. updateIntelMemory: memoria de inteligencia de cada nación (lo último visto) e informes.
 * 19. updateIndicators: cada SCORING.intervalTicks, matriz de indicadores e histórico diario.
 * 20. checkGameEnd: fin por tiempo o victoria anticipada; la partida queda cerrada.
 *
 * Las órdenes diplomáticas se aplican antes del primer tick; un cambio de relación (y el fin de
 * un armisticio, en el paso 16) se nota en el combate del tick siguiente.
 *
 * Las acciones van al final: una provincia conquistada en este tick ya no completa nada, y lo
 * que produzca una acción (edificios, unidades) existe desde el tick siguiente, sin moverse,
 * combatir ni consumir en el mismo tick en que aparece.
 *
 * La lista es la única definición del orden: runTick la recorre y shared/scripts/perf.ts la usa
 * para medir cada paso.
 */
export const TICK_STEPS: readonly {
  name: string;
  run: (state: GameState, events: GameEvent[]) => void;
}[] = [
  { name: 'produce', run: (state) => produce(state) },
  { name: 'markCombats', run: markCombats },
  { name: 'updateSupply', run: updateSupply },
  { name: 'moveArmies', run: moveArmies },
  { name: 'resolveCombat', run: resolveCombat },
  { name: 'resolveConquest', run: resolveConquest },
  { name: 'eliminateNations', run: eliminateNations },
  { name: 'consumeResources', run: consumeResources },
  { name: 'payBuildingUpkeep', run: (state) => payBuildingUpkeep(state) },
  { name: 'applyFoodShortage', run: (state) => applyFoodShortage(state) },
  { name: 'applyWarWeariness', run: (state) => applyWarWeariness(state) },
  { name: 'recoverSociety', run: (state) => recoverSociety(state) },
  { name: 'cancelLostQueues', run: cancelLostQueues },
  { name: 'advanceActions', run: advanceActions },
  { name: 'deliverShipments', run: deliverShipments },
  { name: 'expireTreaties', run: expireTreaties },
  { name: 'recoverReputation', run: (state) => recoverReputation(state) },
  { name: 'updateIntelMemory', run: (state) => updateIntelMemory(state) },
  { name: 'updateIndicators', run: (state) => updateIndicators(state) },
  { name: 'checkGameEnd', run: checkGameEnd },
];

/**
 * Avanza un tick sobre `state`, que se modifica (simulate trabaja sobre su copia). Empieza
 * ordenando el estado por id (canonical.ts): el resultado no depende del orden de las claves.
 */
export function runTick(state: GameState, events: GameEvent[]): void {
  canonicalize(state);
  state.tick++;
  for (const step of TICK_STEPS) step.run(state, events);
}
