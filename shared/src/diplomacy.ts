import { DIPLOMACY } from './data/diplomacy';
import {
  atWar,
  canEnter,
  coalitionOf,
  hasArmistice,
  hostile,
  isAllied,
  pairKey,
  relation,
  setRelation,
} from './relations';
import { startRetreat } from './retreat';
import { findRoute, shortestPath } from './route';
import type {
  Army,
  DiplomacyOrder,
  GameEvent,
  GameState,
  Nation,
  NationId,
  PairKey,
  Proposal,
  Relation,
  Side,
  Treaty,
  ValidationResult,
} from './types';
import { OK, fail } from './validation';
import { getNation, getProvince } from './world';

/** Bandos a los que una nación puede pedir unirse con switchSide. */
const JOINABLE_SIDES: readonly Side[] = ['allies', 'axis'];

/** Relaciones al empezar: alianza dentro del bando, guerra con el contrario, paz con neutrales. */
export function initialRelations(
  nations: Pick<Nation, 'id' | 'side'>[],
): Record<PairKey, Relation> {
  const relations: Record<PairKey, Relation> = {};
  nations.forEach((a, i) => {
    for (const b of nations.slice(i + 1)) {
      relations[pairKey(a.id, b.id)] =
        a.side === 'neutral' || b.side === 'neutral'
          ? 'peace'
          : a.side === b.side
            ? 'alliance'
            : 'war';
    }
  });
  return relations;
}

function penalize(nation: Nation, amount: number): void {
  nation.reputation = Math.max(0, nation.reputation - amount);
}

/** Naciones de un bando, sin `except`, ordenadas por id. */
function membersOf(state: GameState, side: Side, except: NationId): NationId[] {
  return Object.values(state.nations)
    .filter(
      (nation) => nation.side === side && nation.id !== except && nation.eliminatedAt === null,
    )
    .map((nation) => nation.id)
    .sort();
}

/** Nación existente y viva (a una eliminada no se le declara la guerra ni se le propone nada). */
function isKnownNation(state: GameState, id: unknown): id is NationId {
  return (
    typeof id === 'string' &&
    Object.hasOwn(state.nations, id) &&
    state.nations[id]?.eliminatedAt === null
  );
}

/** Motivo por el que dos naciones no pueden firmar ese tratado ahora, o null si pueden. */
function treatyBlocker(
  state: GameState,
  treaty: Exclude<Treaty, 'switchSide'>,
  a: NationId,
  b: NationId,
): string | null {
  switch (treaty) {
    case 'peace':
      return atWar(state, a, b) || hasArmistice(state, a, b)
        ? null
        : 'Solo se firma la paz con quien está en guerra o en armisticio';
    case 'armistice': {
      if (!atWar(state, a, b)) return 'Solo hay armisticio entre naciones en guerra';
      const ended = state.diplomacy.armisticeEnded[pairKey(a, b)];
      return ended !== undefined && state.tick < ended + DIPLOMACY.armisticeCooldownTicks
        ? 'Hace poco que terminó vuestro último armisticio'
        : null;
    }
    case 'alliance':
      if (relation(state, a, b) !== 'peace' || hasArmistice(state, a, b)) {
        return 'Solo se alían naciones en paz';
      }
      return enemiesAcross(state, a, b) ? 'Uno de los dos es enemigo de un aliado del otro' : null;
  }
}

/**
 * Alguien de la coalición de `a` es enemigo (guerra o armisticio) de alguien de la de `b`: aliarse
 * las uniría en una coalición con enemigos dentro.
 */
function enemiesAcross(state: GameState, a: NationId, b: NationId): boolean {
  const theirs = [...coalitionOf(state, b)];
  return [...coalitionOf(state, a)].some((x) => theirs.some((y) => hostile(state, x, y)));
}

/**
 * Separa a `nationId` de la coalición de su enemigo: rompe sus alianzas con los aliados que siguen
 * unidos a `enemy` sin pasar por ella (pasan a estar en paz). Así ninguna coalición contiene dos
 * naciones enemigas.
 */
function separateFrom(
  state: GameState,
  nationId: NationId,
  enemy: NationId,
  reason: 'war' | 'switchSide',
  events: GameEvent[],
): void {
  const nation = getNation(state, nationId);
  const allies = Object.keys(state.nations)
    .filter((id) => id !== nationId && isAllied(state, nationId, id))
    .sort();
  for (const ally of allies) {
    if (!coalitionOf(state, ally, nationId).has(enemy)) continue;
    setRelation(state, nationId, ally, 'peace');
    if (reason === 'war') penalize(nation, DIPLOMACY.reputationPenalty.breakAlliance);
    events.push({
      type: 'allianceBroken',
      tick: state.tick,
      nations: [nationId, ally].sort(),
      reason,
    });
  }
}

// ---------------------------------------------------------------- validación

export function validateDiplomacyOrder(
  state: GameState,
  nationId: NationId,
  order: DiplomacyOrder,
): ValidationResult {
  switch (order.type) {
    case 'declareWar':
      if (!isKnownNation(state, order.target)) return fail('Nación desconocida');
      if (order.target === nationId) return fail('No puedes declararte la guerra');
      return atWar(state, nationId, order.target) ? fail('Ya estáis en guerra') : OK;
    case 'proposeTreaty':
      return order.treaty === 'switchSide'
        ? validateSwitchSide(state, nationId, order.side)
        : validatePairTreaty(state, nationId, order.treaty, order.target);
    case 'respondTreaty':
      return validateResponse(state, nationId, order.proposalId, order.accept);
    default:
      return fail('Orden desconocida');
  }
}

function validatePairTreaty(
  state: GameState,
  nationId: NationId,
  treaty: unknown,
  target: unknown,
): ValidationResult {
  if (treaty !== 'peace' && treaty !== 'alliance' && treaty !== 'armistice') {
    return fail('Tratado desconocido');
  }
  if (!isKnownNation(state, target)) return fail('Nación desconocida');
  if (target === nationId) return fail('No puedes proponerte un tratado a ti mismo');
  const blocker = treatyBlocker(state, treaty, nationId, target);
  if (blocker) return fail(blocker);
  const duplicate = Object.values(state.diplomacy.proposals).some(
    (p) =>
      p.treaty === treaty &&
      ((p.from === nationId && p.to === target) || (p.from === target && p.to === nationId)),
  );
  return duplicate ? fail('Ya hay una propuesta igual pendiente') : OK;
}

function validateSwitchSide(state: GameState, nationId: NationId, side: unknown): ValidationResult {
  if (!JOINABLE_SIDES.includes(side as Side)) return fail('Bando desconocido');
  if (getNation(state, nationId).side === side) return fail('Ya estás en ese bando');
  if (membersOf(state, side as Side, nationId).length === 0) {
    return fail('Ese bando no tiene naciones');
  }
  const duplicate = Object.values(state.diplomacy.proposals).some(
    (p) => p.treaty === 'switchSide' && p.from === nationId,
  );
  return duplicate ? fail('Ya hay una propuesta igual pendiente') : OK;
}

function validateResponse(
  state: GameState,
  nationId: NationId,
  proposalId: unknown,
  accept: unknown,
): ValidationResult {
  const proposal =
    typeof proposalId === 'string' && Object.hasOwn(state.diplomacy.proposals, proposalId)
      ? state.diplomacy.proposals[proposalId]
      : undefined;
  // Una propuesta que la nación no ve (ni la hizo ni la recibe) da el mismo error que una
  // inexistente: no revela las negociaciones ajenas.
  const receiver =
    proposal !== undefined &&
    (proposal.treaty === 'switchSide'
      ? getNation(state, nationId).side === proposal.side
      : proposal.to === nationId);
  if (!proposal || (proposal.from !== nationId && !receiver)) {
    return fail('Propuesta desconocida');
  }
  if (typeof accept !== 'boolean') return fail('Respuesta inválida');

  if (proposal.treaty === 'switchSide') {
    if (proposal.from === nationId) return fail('La propuesta no es para ti');
    const answered = proposal.accepted.includes(nationId) || proposal.rejected.includes(nationId);
    return answered ? fail('Ya has respondido') : OK;
  }
  if (proposal.to !== nationId) return fail('La propuesta no es para ti');
  if (!accept) return OK;
  const blocker = treatyBlocker(state, proposal.treaty, proposal.from, proposal.to);
  return blocker ? fail(`La propuesta ya no es válida: ${blocker}`) : OK;
}

// ---------------------------------------------------------------- aplicación

/** Aplica una orden diplomática ya validada. */
export function applyDiplomacyOrder(
  state: GameState,
  nationId: NationId,
  order: DiplomacyOrder,
  events: GameEvent[],
): void {
  switch (order.type) {
    case 'declareWar':
      declareWar(state, nationId, order.target, events);
      return;
    case 'proposeTreaty': {
      const base = {
        id: `p${state.nextId++}`,
        from: nationId,
        expiresAt: state.tick + DIPLOMACY.proposalTicks,
      };
      const proposal: Proposal =
        order.treaty === 'switchSide'
          ? { ...base, treaty: 'switchSide', side: order.side, accepted: [], rejected: [] }
          : { ...base, treaty: order.treaty, to: order.target };
      state.diplomacy.proposals[proposal.id] = proposal;
      events.push({ type: 'treatyProposed', tick: state.tick, proposal });
      return;
    }
    case 'respondTreaty': {
      const proposal = state.diplomacy.proposals[order.proposalId];
      if (proposal) respond(state, nationId, proposal, order.accept, events);
      return;
    }
  }
}

/**
 * Guerra inmediata. Penaliza la reputación según lo que se rompe: un armisticio
 * (breakArmistice), una alianza (breakAlliance + declareWarOnPeace) o una paz (declareWarOnPeace).
 * Además rompe sus alianzas con los aliados del objetivo (breakAlliance por cada una).
 */
function declareWar(state: GameState, by: NationId, target: NationId, events: GameEvent[]): void {
  const nation = getNation(state, by);
  const penalty = DIPLOMACY.reputationPenalty;
  if (hasArmistice(state, by, target)) {
    delete state.diplomacy.armistices[pairKey(by, target)];
    state.diplomacy.armisticeEnded[pairKey(by, target)] = state.tick;
    penalize(nation, penalty.breakArmistice);
  } else if (isAllied(state, by, target)) {
    penalize(nation, penalty.breakAlliance + penalty.declareWarOnPeace);
  } else {
    penalize(nation, penalty.declareWarOnPeace);
  }
  setRelation(state, by, target, 'war');
  events.push({ type: 'warDeclared', tick: state.tick, by, target });
  separateFrom(state, by, target, 'war', events);
  reviewRoutes(state, events);
}

function respond(
  state: GameState,
  nationId: NationId,
  proposal: Proposal,
  accept: boolean,
  events: GameEvent[],
): void {
  if (proposal.treaty === 'switchSide') {
    (accept ? proposal.accepted : proposal.rejected).push(nationId);
    // Mayoría sobre los miembros actuales del bando.
    const members = membersOf(state, proposal.side, proposal.from);
    const accepted = proposal.accepted.filter((id) => members.includes(id)).length;
    const rejected = proposal.rejected.filter((id) => members.includes(id)).length;
    if (accepted * 2 > members.length) {
      delete state.diplomacy.proposals[proposal.id];
      switchSide(state, proposal.from, proposal.side, events);
    } else if (rejected * 2 >= members.length) {
      delete state.diplomacy.proposals[proposal.id];
      events.push({ type: 'treatyRejected', tick: state.tick, proposalId: proposal.id, proposal });
    }
    return;
  }
  delete state.diplomacy.proposals[proposal.id];
  if (!accept) {
    events.push({ type: 'treatyRejected', tick: state.tick, proposalId: proposal.id, proposal });
    return;
  }
  signTreaty(state, proposal.treaty, proposal.from, proposal.to, events);
}

function signTreaty(
  state: GameState,
  treaty: Exclude<Treaty, 'switchSide'>,
  a: NationId,
  b: NationId,
  events: GameEvent[],
): void {
  const key = pairKey(a, b);
  switch (treaty) {
    case 'peace':
      setRelation(state, a, b, 'peace');
      delete state.diplomacy.armistices[key];
      break;
    case 'armistice':
      setRelation(state, a, b, 'peace');
      state.diplomacy.armistices[key] = state.tick + DIPLOMACY.armisticeTicks;
      break;
    case 'alliance':
      setRelation(state, a, b, 'alliance');
      break;
  }
  events.push({ type: 'treatySigned', tick: state.tick, treaty, nations: [a, b].sort() });
  reviewRoutes(state, events);
}

/**
 * La nación se pasa a `side`: rompe sus alianzas (queda en guerra con sus antiguos aliados), se
 * alía con las naciones de su nuevo bando y sus ejércitos en territorio de antiguos aliados se
 * retiran. Pierde moral en todos sus ejércitos y reputación.
 */
function switchSide(state: GameState, nationId: NationId, side: Side, events: GameEvent[]): void {
  const nation = getNation(state, nationId);
  const from = nation.side;
  const formerAllies = Object.keys(state.nations).filter(
    (other) => other !== nationId && isAllied(state, nationId, other),
  );
  for (const other of Object.values(state.nations)) {
    if (other.id === nationId) continue;
    if (formerAllies.includes(other.id)) {
      setRelation(state, nationId, other.id, 'war');
    } else if (other.side === side) {
      setRelation(state, nationId, other.id, 'alliance');
      delete state.diplomacy.armistices[pairKey(nationId, other.id)];
    }
  }
  nation.side = side;
  penalize(nation, DIPLOMACY.reputationPenalty.switchSide);
  events.push({ type: 'sideSwitched', tick: state.tick, nationId, from, to: side });
  // Si su nuevo bando está aliado con alguno de sus enemigos, se separa de ellos.
  for (const other of Object.keys(state.nations).sort()) {
    if (hostile(state, nationId, other) && coalitionOf(state, nationId).has(other)) {
      separateFrom(state, nationId, other, 'switchSide', events);
    }
  }

  for (const army of Object.values(state.armies)) {
    if (army.owner !== nationId) continue;
    army.morale = Math.max(0, army.morale - DIPLOMACY.switchSideMoralePenalty);
    const owner = getProvince(state, army.province).owner;
    if (owner !== null && formerAllies.includes(owner)) withdraw(state, army, events);
  }
  reviewRoutes(state, events);
}

// ---------------------------------------------------------------- rutas

/**
 * El ejército sale del territorio en el que está hacia la provincia propia más cercana, usando la
 * retirada (no combate y solo le persiguen naciones en guerra con la suya). Puede cruzar el
 * territorio del que sale. Si no hay camino, se queda parado.
 */
function withdraw(state: GameState, army: Army, events: GameEvent[]): void {
  if (army.retreat !== null) return;
  const leaving = getProvince(state, army.province).owner;
  const path = shortestPath(
    state,
    army.province,
    (province) => province.owner === army.owner,
    (province) => canEnter(state, army.owner, province) || province.owner === leaving,
  );
  if (path) {
    startRetreat(army, path);
  } else {
    army.path = [];
    army.progressKm = 0;
  }
  events.push({
    type: 'armyRerouted',
    tick: state.tick,
    armyId: army.id,
    nationId: army.owner,
    result: path ? 'withdrawing' : 'stranded',
  });
}

/**
 * Tras un cambio de relación: los ejércitos que están donde ya no pueden estar se retiran, y los
 * que tienen una ruta por provincias prohibidas la recalculan hasta el mismo destino o, si no hay
 * camino, se detienen en su provincia actual.
 */
export function reviewRoutes(state: GameState, events: GameEvent[]): void {
  for (const army of Object.values(state.armies)) {
    if (!canEnter(state, army.owner, getProvince(state, army.province))) {
      withdraw(state, army, events);
      continue;
    }
    if (army.retreat !== null || army.path.length === 0) continue;
    if (army.path.every((id) => canEnter(state, army.owner, getProvince(state, id)))) continue;

    const destination = army.path.at(-1);
    const route =
      destination === undefined ? null : findRoute(state, army.province, destination, army.owner);
    if (route && route.length > 0) {
      if (route[0] !== army.path[0]) army.progressKm = 0;
      army.path = route;
    } else {
      army.path = [];
      army.progressKm = 0;
    }
    events.push({
      type: 'armyRerouted',
      tick: state.tick,
      armyId: army.id,
      nationId: army.owner,
      result: route && route.length > 0 ? 'rerouted' : 'stopped',
    });
  }
}
