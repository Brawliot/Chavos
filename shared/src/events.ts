import { alliedSet } from './relations';
import type { GameEvent, GameState, NationId, ProvinceId } from './types';
import { interceptedNations, proposalVisibleTo, seenProvinces } from './view';

/** Lo que una nación sabe ahora, para decidir qué eventos puede conocer. */
interface Viewer {
  state: GameState;
  id: NationId;
  /** Ella y sus aliados. */
  friends: Set<NationId>;
  /** Provincias que ve ahora (con reconocimiento). */
  seen: Set<ProvinceId>;
  intercepted: Set<NationId>;
}

/** El evento de un tipo (también los que comparten forma con otros tipos, como armyDestroyed). */
export type EventOf<T extends GameEvent['type']> = GameEvent extends infer E
  ? E extends { type: infer U }
    ? T extends U
      ? E
      : never
    : never
  : never;

type Rule<T extends GameEvent['type']> = (viewer: Viewer, event: EventOf<T>) => boolean;

const always = () => true;
const own = (viewer: Viewer, event: { nationId: NationId }) => event.nationId === viewer.id;
const friendly = (viewer: Viewer, nationId: NationId) => viewer.friends.has(nationId);
const seen = (viewer: Viewer, provinceId: ProvinceId) => viewer.seen.has(provinceId);

/**
 * Lista de lo permitido: qué eventos de cada tipo puede conocer una nación. Es la misma frontera
 * que viewFor:
 * - Privados (órdenes rechazadas, colas, investigación, informes): solo los suyos.
 * - De ejércitos: los suyos y los de sus aliados (comparten visión) y los que pasan donde ve.
 * - Suministro: el suyo y el de sus aliados (comparten red).
 * - Construcciones y reclutamiento: los suyos y los de las provincias que ve.
 * - Combates: donde ve o en los que participa un amigo.
 * - Públicos: guerras, tratados firmados, cambios de bando, conquistas (el mapa es público),
 *   eliminaciones y el fin de la partida.
 * - Propuestas: como en viewFor (le incumben o las intercepta).
 * - Ayuda: el que envía y el que recibe. Espionaje descubierto: el espía y el objetivo.
 * Un tipo nuevo de evento no compila hasta que se añade aquí su regla.
 */
const RULES: { [T in GameEvent['type']]: Rule<T> } = {
  orderRejected: own,
  armyArrived: (v, e) => friendly(v, e.nationId) || seen(v, e.provinceId),
  armyRetreating: (v, e) => friendly(v, e.nationId) || seen(v, e.from) || seen(v, e.to),
  armySurrendered: (v, e) => friendly(v, e.nationId) || seen(v, e.provinceId),
  armyDestroyed: (v, e) => friendly(v, e.nationId) || seen(v, e.provinceId),
  armyOutOfSupply: (v, e) => friendly(v, e.nationId),
  armyRerouted: (v, e) => friendly(v, e.nationId),
  combatStarted: (v, e) => seen(v, e.provinceId) || e.nationIds.some((id) => friendly(v, id)),
  combatEnded: (v, e) => seen(v, e.provinceId) || e.winners.some((id) => friendly(v, id)),
  provinceConquered: always,
  actionCompleted: own,
  actionsCancelled: own,
  buildingCompleted: (v, e) => e.nationId === v.id || seen(v, e.provinceId),
  unitsRecruited: (v, e) => e.nationId === v.id || seen(v, e.provinceId),
  infrastructureImproved: (v, e) => e.nationId === v.id || seen(v, e.provinceId),
  techResearched: own,
  warDeclared: always,
  treatyProposed: (v, e) => proposalVisibleTo(v.state, v.id, e.proposal, v.intercepted),
  treatySigned: always,
  treatyRejected: (v, e) => proposalVisibleTo(v.state, v.id, e.proposal, v.intercepted),
  proposalExpired: (v, e) => proposalVisibleTo(v.state, v.id, e.proposal, v.intercepted),
  sideSwitched: always,
  armisticeEnded: always,
  allianceBroken: always,
  resourcesSent: (v, e) => e.from === v.id || e.to === v.id,
  resourcesDelivered: (v, e) => e.from === v.id || e.to === v.id,
  shipmentLost: (v, e) => e.from === v.id || e.to === v.id,
  nationEliminated: always,
  intelReport: (v, e) => e.nationId === v.id,
  spyDiscovered: (v, e) => e.spy === v.id || e.target === v.id,
  depotEmpty: (v, e) => friendly(v, e.nationId),
  depotIsolated: (v, e) => friendly(v, e.nationId),
  gameEnded: always,
};

/**
 * Eventos que la nación puede conocer, en el mismo orden. `state` es el estado tras el avance
 * que produjo los eventos: se filtra con lo que la nación ve ahora, como viewFor.
 */
export function eventsFor(state: GameState, nationId: NationId, events: GameEvent[]): GameEvent[] {
  if (events.length === 0) return [];
  const viewer: Viewer = {
    state,
    id: nationId,
    friends: alliedSet(state, nationId),
    seen: seenProvinces(state, nationId),
    intercepted: interceptedNations(state, nationId),
  };
  return events.filter((event) =>
    (RULES[event.type] as (v: Viewer, e: GameEvent) => boolean)(viewer, event),
  );
}
