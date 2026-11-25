import { sortedRecord, valuesById } from './canonical';
import { activeReports, armyDetail, armySize, mainUnitType, reconnoitredProvinces } from './intel';
import { isAllied } from './relations';
import { depotData, supplyNetworkOf } from './supply';
import type {
  Army,
  ArmyDetail,
  ArmyId,
  ArmySize,
  Baseline,
  DailyRecord,
  Diplomacy,
  Dimension,
  Economy,
  GameConfig,
  GameResult,
  GameState,
  Indicators,
  IntelReport,
  Nation,
  NationId,
  NationQueues,
  Proposal,
  Province,
  ProvinceId,
  Resources,
  Shipment,
  TechId,
  UnitType,
  WarStats,
} from './types';
import { visibleProvinces } from './vision';

export { visibleProvinces };

/**
 * Todo lo que se envía a una nación se construye campo a campo (lista de lo permitido), nunca
 * copiando el estado y quitando lo privado: así un campo nuevo no se filtra por descuido.
 */

export interface NationView extends Pick<
  Nation,
  'id' | 'name' | 'side' | 'playable' | 'capitals' | 'reputation' | 'expectations' | 'eliminatedAt'
> {
  /** Solo los propios: recursos, colas (también investigación e inteligencia), balance, etc. */
  resources: Resources | null;
  queues: NationQueues | null;
  economy: Economy | null;
  techs: TechId[] | null;
  /** Los propios, o los de una nación cuya matriz se ha robado (informe stealIntel vigente). */
  indicators: Indicators | null;
  history: DailyRecord[] | null;
  warStats: WarStats | null;
  aid: Nation['aid'] | null;
  baseline: Baseline | null;
  intelReports: IntelReport[] | null;
  /** Lo público de todas las naciones: puntuación total y aspecto geopolítico. */
  publicScore: PublicScore;
}

export interface PublicScore {
  total: number;
  geopolitical: number;
  geopoliticalCells: Record<Dimension, number>;
}

export interface ProvinceView extends Pick<
  Province,
  | 'id'
  | 'name'
  | 'owner'
  | 'terrain'
  | 'neighbors'
  | 'seaRoutes'
  | 'population'
  | 'center'
  | 'polygon'
> {
  /**
   * visible: se ve ahora (a simple vista, por un aliado o por reconocimiento); lastKnown: no se
   * ve, pero se recuerda; unknown: nunca se ha visto (o se ha olvidado). El mapa (dueño, terreno,
   * población) es público.
   */
  visibility: 'visible' | 'lastKnown' | 'unknown';
  /** Tick de la información (el actual si se ve). */
  seenAt: number | null;
  buildings: Province['buildings'] | null;
  /** Infraestructura: de las propias y aliadas, y de las ajenas que se ven ahora. */
  infrastructure: number | null;
  /** Naciones que combaten allí (sin su fortuna). Solo si se ve. */
  combat: { nations: NationId[] } | null;
  capture: Province['capture'];
  /** Solo de las provincias propias o aliadas. */
  stability: number | null;
  support: number | null;
}

export interface ArmyView {
  id: ArmyId;
  owner: NationId;
  province: ProvinceId;
  /** own: propio; visible: se ve ahora; lastKnown: lo último que se vio (con su tick). */
  visibility: 'own' | 'visible' | 'lastKnown';
  seenAt: number;
  size: ArmySize;
  mainType: UnitType;
  /** Detalle exacto: propios, aliados o con reconocimiento. */
  detail: ArmyDetail | null;
  /** Estado completo (ruta, suministro...): solo de los propios. */
  full: Army | null;
}

/** Red de suministro del grupo de aliados de la nación (supply.ts). */
export interface SupplyView {
  /** Provincias alcanzadas: coste desde su fuente y capacidad actual. */
  provinces: Record<ProvinceId, { source: ProvinceId; cost: number; capacity: number }>;
  /** Depósitos propios y aliados: reserva, máximo y si están conectados con una capital. */
  depots: Record<ProvinceId, { reserve: number; max: number; connected: boolean }>;
}

export interface GameView {
  tick: number;
  nationId: NationId;
  nations: Record<NationId, NationView>;
  provinces: Record<ProvinceId, ProvinceView>;
  armies: Record<ArmyId, ArmyView>;
  /** Provincias que se ven ahora (incluidas las de reconocimientos vigentes). */
  visibleProvinces: ProvinceId[];
  /** Su red de suministro y la de sus aliados; las reservas de depósitos ajenos no se ven. */
  supply: SupplyView;
  /**
   * Relaciones, armisticios, bandos y reputaciones son públicos. Las propuestas solo las ven las
   * naciones implicadas, y las del objetivo de una interceptación vigente.
   */
  diplomacy: Diplomacy;
  /** Envíos de recursos en los que participa la nación. */
  shipments: Shipment[];
  config: GameConfig;
  /** El resultado final es público. */
  result: GameResult | null;
}

/** La nación propone, recibe la propuesta o es miembro del bando al que alguien quiere pasarse. */
export function isInvolved(state: GameState, nationId: NationId, proposal: Proposal): boolean {
  if (proposal.from === nationId) return true;
  return proposal.treaty === 'switchSide'
    ? state.nations[nationId]?.side === proposal.side
    : proposal.to === nationId;
}

function nationView(
  state: GameState,
  viewer: NationId,
  nation: Nation,
  stolen: Set<NationId>,
): NationView {
  const own = nation.id === viewer;
  return {
    id: nation.id,
    name: nation.name,
    side: nation.side,
    playable: nation.playable,
    capitals: nation.capitals,
    reputation: nation.reputation,
    expectations: nation.expectations,
    eliminatedAt: nation.eliminatedAt,
    resources: own ? nation.resources : null,
    queues: own ? { ...nation.queues, provinces: sortedRecord(nation.queues.provinces) } : null,
    economy: own ? nation.economy : null,
    techs: own ? nation.techs : null,
    indicators: own || stolen.has(nation.id) ? nation.indicators : null,
    history: own ? nation.history : null,
    warStats: own ? nation.warStats : null,
    aid: own ? nation.aid : null,
    baseline: own ? nation.baseline : null,
    intelReports: own ? nation.intelReports : null,
    publicScore: {
      total: nation.indicators.total,
      geopolitical: nation.indicators.aspects.geopolitical,
      geopoliticalCells: nation.indicators.matrix.geopolitical,
    },
  };
}

function provinceView(
  state: GameState,
  viewer: Nation,
  province: Province,
  seen: Set<ProvinceId>,
): ProvinceView {
  const friendly = province.owner !== null && isAllied(state, viewer.id, province.owner);
  const visible = friendly || seen.has(province.id);
  const remembered = viewer.intel.provinces[province.id];
  return {
    id: province.id,
    name: province.name,
    owner: province.owner,
    terrain: province.terrain,
    neighbors: province.neighbors,
    population: province.population,
    center: province.center,
    polygon: province.polygon,
    seaRoutes: province.seaRoutes,
    visibility: visible ? 'visible' : remembered ? 'lastKnown' : 'unknown',
    seenAt: visible ? state.tick : (remembered?.tick ?? null),
    buildings: visible
      ? sortedRecord(province.buildings)
      : remembered
        ? sortedRecord(remembered.buildings)
        : null,
    infrastructure: visible ? province.infrastructure : null,
    combat:
      visible && province.combat ? { nations: Object.keys(province.combat.fortune).sort() } : null,
    capture: visible ? province.capture : null,
    stability: friendly ? province.stability : null,
    support: friendly ? province.support : null,
  };
}

function supplyView(state: GameState, nationId: NationId): SupplyView {
  const network = supplyNetworkOf(state, nationId);
  const provinces: SupplyView['provinces'] = {};
  for (const id of Object.keys(network.nodes).sort()) {
    const node = network.nodes[id];
    if (node)
      provinces[id] = { source: node.source, cost: node.cost, capacity: network.capacity[id] ?? 0 };
  }
  const depots: SupplyView['depots'] = {};
  for (const province of valuesById(state.provinces)) {
    const friendly = province.owner !== null && isAllied(state, nationId, province.owner);
    if (!friendly || !province.depot) continue;
    depots[province.id] = {
      reserve: province.depot.reserve,
      max: depotData(province.buildings)?.supplyReserve ?? 0,
      connected: province.depot.connected,
    };
  }
  return { provinces, depots };
}

function armiesView(
  state: GameState,
  viewer: Nation,
  seen: Set<ProvinceId>,
  detailed: Set<ProvinceId>,
): Record<ArmyId, ArmyView> {
  const armies: Record<ArmyId, ArmyView> = {};
  for (const army of valuesById(state.armies)) {
    const own = army.owner === viewer.id;
    const allied = isAllied(state, viewer.id, army.owner);
    if (!allied && !seen.has(army.province)) continue;
    armies[army.id] = {
      id: army.id,
      owner: army.owner,
      province: army.province,
      visibility: own ? 'own' : 'visible',
      seenAt: state.tick,
      size: armySize(army),
      mainType: mainUnitType(army),
      detail: allied || detailed.has(army.province) ? armyDetail(army) : null,
      full: own ? army : null,
    };
  }
  for (const id of Object.keys(viewer.intel.armies).sort()) {
    const sighting = viewer.intel.armies[id];
    if (!sighting || armies[id]) continue;
    armies[id] = {
      id,
      owner: sighting.owner,
      province: sighting.province,
      visibility: 'lastKnown',
      seenAt: sighting.tick,
      size: sighting.size,
      mainType: sighting.mainType,
      detail: sighting.detail,
      full: null,
    };
  }
  return sortedRecord(armies);
}

/** Provincias que la nación ve ahora: a simple vista, por sus aliados o por reconocimiento. */
export function seenProvinces(state: GameState, nationId: NationId): Set<ProvinceId> {
  const seen = visibleProvinces(state, nationId);
  for (const id of reconnoitredProvinces(state, nationId)) seen.add(id);
  return seen;
}

/** Naciones cuyas propuestas ve por una interceptación vigente. */
export function interceptedNations(state: GameState, nationId: NationId): Set<NationId> {
  return new Set(
    activeReports(state, nationId, 'intercept').flatMap((r) => (r.target ? [r.target] : [])),
  );
}

/** La nación puede ver la propuesta: le incumbe o incumbe a alguien a quien intercepta. */
export function proposalVisibleTo(
  state: GameState,
  nationId: NationId,
  proposal: Proposal,
  intercepted: Set<NationId> = interceptedNations(state, nationId),
): boolean {
  return (
    isInvolved(state, nationId, proposal) ||
    [...intercepted].some((target) => isInvolved(state, target, proposal))
  );
}

/**
 * Estado filtrado para enviar a una nación: lo que ve ahora, lo último que recuerda (con su
 * tick), el detalle solo donde corresponde (propios, aliados, reconocimiento) y lo revelado por
 * sus informes vigentes. Nada de lo privado de las demás naciones, ni el RNG ni la fortuna.
 * Naciones, provincias y ejércitos van en orden de id (no en el orden del estado).
 */
export function viewFor(state: GameState, nationId: NationId): GameView {
  const viewer = state.nations[nationId];
  if (!viewer) throw new Error(`Nación desconocida: ${nationId}`);
  const detailed = reconnoitredProvinces(state, nationId);
  const seen = seenProvinces(state, nationId);
  const stolen = new Set(
    activeReports(state, nationId, 'stealIntel').flatMap((r) => (r.target ? [r.target] : [])),
  );
  const intercepted = interceptedNations(state, nationId);

  const nations: Record<NationId, NationView> = {};
  for (const nation of valuesById(state.nations)) {
    nations[nation.id] = nationView(state, nationId, nation, stolen);
  }
  const provinces: Record<ProvinceId, ProvinceView> = {};
  for (const province of valuesById(state.provinces)) {
    provinces[province.id] = provinceView(state, viewer, province, seen);
  }

  // Se calcula sobre el estado (sin modificarlo) y se copia solo la vista: copiar el estado
  // entero costaba casi un milisegundo (sobre todo por el histórico diario de todas las naciones).
  return structuredClone({
    tick: state.tick,
    nationId,
    nations,
    provinces,
    armies: armiesView(state, viewer, seen, detailed),
    visibleProvinces: [...seen].sort(),
    supply: supplyView(state, nationId),
    diplomacy: {
      relations: sortedRecord(state.diplomacy.relations),
      armistices: sortedRecord(state.diplomacy.armistices),
      armisticeEnded: sortedRecord(state.diplomacy.armisticeEnded),
      proposals: Object.fromEntries(
        Object.entries(sortedRecord(state.diplomacy.proposals)).filter(([, proposal]) =>
          proposalVisibleTo(state, nationId, proposal, intercepted),
        ),
      ),
    },
    shipments: state.shipments.filter((s) => s.from === nationId || s.to === nationId),
    config: state.config,
    result: state.result,
  });
}
