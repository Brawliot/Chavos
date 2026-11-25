import { cancelAction, findAction, queueAction, validateQueueAction } from './actions/queues';
import { sendResources, validateSendResources } from './aid';
import { mergeInto, splitUnits } from './armies';
import { applyDiplomacyOrder, validateDiplomacyOrder } from './diplomacy';
import { FORMATIONS, POSTURES } from './data/rules';
import { nearestRetreatProvince, retreatOptions, startRetreat } from './retreat';
import { findRoute } from './route';
import type {
  Army,
  ArmyId,
  ArmyOrder,
  GameEvent,
  GameState,
  NationId,
  Order,
  ProvinceId,
  ValidationResult,
} from './types';
import { OK, fail } from './validation';
import { getNation, getProvince } from './world';

function validateDestination(state: GameState, army: Army, to: ProvinceId): ValidationResult {
  if (!Object.hasOwn(state.provinces, to)) return fail('Provincia desconocida');
  if (to === army.province) return fail('El ejército ya está en esa provincia');
  return findRoute(state, army.province, to, army.owner)
    ? OK
    : fail('No hay ruta hasta el destino');
}

/** Las órdenes llegan de la red: se comprueba todo, también los valores que el tipo ya garantiza. */
export function validateOrder(
  state: GameState,
  nationId: NationId,
  order: Order,
): ValidationResult {
  if (state.result) return fail('La partida ha terminado');
  if (!Object.hasOwn(state.nations, nationId)) return fail('Nación desconocida');
  if (getNation(state, nationId).eliminatedAt !== null) {
    return fail('Tu nación ha sido eliminada');
  }
  switch (order.type) {
    case 'queueAction':
      return validateQueueAction(state, nationId, order);
    case 'cancelAction':
      return findAction(getNation(state, nationId), order.actionId)
        ? OK
        : fail('Acción desconocida');
    case 'move':
    case 'setFormation':
    case 'setPosture':
    case 'stop':
    case 'retreat':
    case 'mergeArmies':
    case 'splitArmy':
      return validateArmyOrder(state, nationId, order);
    case 'declareWar':
    case 'proposeTreaty':
    case 'respondTreaty':
      return validateDiplomacyOrder(state, nationId, order);
    case 'sendResources':
      return validateSendResources(state, nationId, order.target, order.resources);
    default:
      return fail('Orden desconocida');
  }
}

function validateArmyOrder(
  state: GameState,
  nationId: NationId,
  order: ArmyOrder,
): ValidationResult {
  const army = Object.hasOwn(state.armies, order.armyId) ? state.armies[order.armyId] : undefined;
  // Un ejército ajeno da el mismo error que uno inexistente: no revela qué ids existen.
  if (!army || army.owner !== nationId) return fail('Ejército desconocido');
  if (army.retreat !== null && order.type !== 'retreat')
    return fail('El ejército está en retirada');

  switch (order.type) {
    case 'move':
      return validateDestination(state, army, order.to);
    case 'setFormation':
      return Object.hasOwn(FORMATIONS, order.formation) ? OK : fail('Formación desconocida');
    case 'setPosture':
      return Object.hasOwn(POSTURES, order.posture) ? OK : fail('Postura desconocida');
    case 'stop':
      return OK;
    case 'retreat': {
      const options = retreatOptions(state, army);
      if (order.to === undefined) {
        return options.length > 0 ? OK : fail('No hay provincia propia vecina a la que retirarse');
      }
      return options.includes(order.to)
        ? OK
        : fail('Solo puedes retirarte a una provincia propia vecina sin combate');
    }
    case 'mergeArmies':
      return validateMerge(state, army, order.otherArmyId);
    case 'splitArmy':
      return validateSplit(state, army, order.unitIndexes);
  }
}

function inCombat(state: GameState, army: Army): boolean {
  return getProvince(state, army.province).combat !== null;
}

function validateMerge(state: GameState, army: Army, otherArmyId: ArmyId): ValidationResult {
  const other = Object.hasOwn(state.armies, otherArmyId) ? state.armies[otherArmyId] : undefined;
  if (!other || other.owner !== army.owner) return fail('El otro ejército no es tuyo');
  if (other.id === army.id) return fail('No puedes unir un ejército consigo mismo');
  if (other.province !== army.province) return fail('Los ejércitos no están en la misma provincia');
  if (other.retreat !== null) return fail('El otro ejército está en retirada');
  if (inCombat(state, army)) return fail('No se puede con combate en la provincia');
  return OK;
}

function validateSplit(state: GameState, army: Army, unitIndexes: unknown): ValidationResult {
  if (!Array.isArray(unitIndexes) || unitIndexes.length === 0) return fail('Sin unidades');
  const valid = unitIndexes.every(
    (index) => Number.isInteger(index) && index >= 0 && index < army.units.length,
  );
  if (!valid || new Set(unitIndexes).size !== unitIndexes.length) {
    return fail('Unidades inválidas');
  }
  if (unitIndexes.length >= army.units.length) return fail('Debe quedar alguna unidad');
  if (inCombat(state, army)) return fail('No se puede con combate en la provincia');
  return OK;
}

/** Aplica una orden ya validada. Las diplomáticas emiten eventos. */
export function applyOrder(
  state: GameState,
  nationId: NationId,
  order: Order,
  events: GameEvent[],
): void {
  switch (order.type) {
    case 'queueAction':
      queueAction(state, nationId, order);
      return;
    case 'cancelAction':
      cancelAction(state, nationId, order.actionId);
      return;
    case 'declareWar':
    case 'proposeTreaty':
    case 'respondTreaty':
      applyDiplomacyOrder(state, nationId, order, events);
      return;
    case 'sendResources':
      sendResources(state, nationId, order.target, order.resources, events);
      return;
    default:
      applyArmyOrder(state, order);
  }
}

function applyArmyOrder(state: GameState, order: ArmyOrder): void {
  const army = state.armies[order.armyId];
  if (!army) return;
  switch (order.type) {
    case 'move': {
      const route = findRoute(state, army.province, order.to, army.owner) ?? [];
      // Si el primer paso no cambia se conserva lo ya avanzado.
      if (route[0] !== army.path[0]) army.progressKm = 0;
      army.path = route;
      break;
    }
    case 'setFormation':
      army.formation = order.formation;
      break;
    case 'setPosture':
      army.posture = order.posture;
      break;
    case 'stop':
      army.path = [];
      army.progressKm = 0;
      break;
    case 'retreat': {
      const to = order.to ?? nearestRetreatProvince(state, army);
      if (to) startRetreat(army, [to]);
      break;
    }
    case 'mergeArmies': {
      const other = state.armies[order.otherArmyId];
      if (!other) break;
      mergeInto(army, other);
      delete state.armies[other.id];
      break;
    }
    case 'splitArmy':
      splitUnits(state, army, order.unitIndexes);
      break;
  }
}
