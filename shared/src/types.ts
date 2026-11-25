export type NationId = string;
export type ProvinceId = string;
export type ArmyId = string;
export type Point = [number, number];

/** Bando de una nación. Las relaciones reales entre naciones están en GameState.diplomacy. */
export type Side = 'allies' | 'axis' | 'neutral';
export type Relation = 'war' | 'peace' | 'alliance';
export type ProposalId = string;
export type Resource = 'money' | 'food' | 'oil' | 'steel' | 'manpower';
export type Resources = Record<Resource, number>;
export type Terrain = 'plains' | 'forest' | 'mountain' | 'city' | 'coast';
export type ArmorClass = 'unarmored' | 'armored' | 'air' | 'naval' | 'building';
export type UnitType = 'infantry' | 'armor' | 'artillery' | 'mediumArmor';
export type Formation = 'line' | 'column' | 'dispersed' | 'entrenched' | 'wedge';
export type Posture = 'assault' | 'defend' | 'flank' | 'hold';
export type BuildingType =
  'factory' | 'barracks' | 'fortification' | 'depot' | 'intelligenceOffice' | 'port';
export type SpyMissionType = 'stealIntel' | 'stealTech' | 'sabotage' | 'intercept';
/** Tamaño aproximado de un ejército visto a simple vista (umbrales en INTEL.armySize). */
export type ArmySize = 'small' | 'medium' | 'large';
export type TechId =
  | 'improvedArmor'
  | 'fieldArtillery'
  | 'mediumTank'
  | 'assemblyLine'
  | 'refining'
  | 'improvedFactories';

/** Ingresos, gastos y balance (ingresos − gastos) de cada recurso en el último tick. */
export interface Economy {
  income: Resources;
  expenses: Resources;
  balance: Resources;
}

export interface Nation {
  id: NationId;
  name: string;
  side: Side;
  /**
   * Jugable (la lleva un jugador). Las no jugables (menores y neutrales, de la IA) no cuentan para
   * el mejor jugador ni aparecen en el ranking de jugadores; para el resto de reglas, sí.
   */
  playable: boolean;
  resources: Resources;
  /** Capitales: todas son fuente de suministro. Si hace falta "la principal", es la primera. */
  capitals: ProvinceId[];
  queues: NationQueues;
  economy: Economy;
  /** Tecnologías completadas, en el orden en que se investigaron. */
  techs: TechId[];
  /** 0-100. Pública. */
  reputation: number;
  /** Puntuación esperada en cada aspecto (datos del escenario): la base de la puntuación relativa. */
  expectations: Record<Aspect, number>;
  /** Tick en que quedó eliminada (sin provincias), o null si sigue viva. */
  eliminatedAt: number | null;
  /** Valores al empezar la partida, la referencia de los indicadores "respecto al inicial". */
  baseline: Baseline;
  warStats: WarStats;
  /** Ayuda enviada y recibida en los últimos AID.historyTicks ticks. */
  aid: { sent: AidRecord[]; received: AidRecord[] };
  /** Última matriz de indicadores y puntuación (se recalculan cada SCORING.intervalTicks). */
  indicators: Indicators;
  /** Un registro por día de juego. */
  history: DailyRecord[];
  /** Lo último que la nación vio de lo que ya no ve (privado). */
  intel: IntelMemory;
  /** Informes de inteligencia propios (privados). */
  intelReports: IntelReport[];
}

/** Detalle exacto de un ejército: solo propios, aliados o con reconocimiento. */
export interface ArmyDetail {
  units: Unit[];
  formation: Formation;
  posture: Posture;
  morale: number;
}

/** Lo que se sabe de un ejército ajeno visto en un tick. */
export interface ArmySighting {
  tick: number;
  owner: NationId;
  province: ProvinceId;
  size: ArmySize;
  mainType: UnitType;
  /** Solo si se vio con detalle (reconocimiento). */
  detail: ArmyDetail | null;
}

/**
 * Memoria de inteligencia: lo último visto de cada provincia y ejército ajenos que ya no se ven.
 * Una entrada por provincia y por ejército; se olvida lo más antiguo que INTEL.memoryTicks.
 */
export interface IntelMemory {
  provinces: Partial<Record<ProvinceId, { tick: number; buildings: Province['buildings'] }>>;
  armies: Partial<Record<ArmyId, ArmySighting>>;
}

export interface IntelReport {
  id: string;
  kind: 'reconnaissance' | SpyMissionType;
  tick: number;
  target: NationId | null;
  provinceId: ProvinceId | null;
  success: boolean;
  /** El objetivo descubrió quién fue. */
  discovered: boolean;
  /** Hasta cuándo revela información (reconocimiento, stealIntel, intercept); null si no revela. */
  expiresAt: number | null;
  /** Datos obtenidos en el momento de la misión. */
  findings: {
    indicators?: Indicators;
    tech?: TechId;
    sabotaged?: { building: BuildingType; level: number };
    proposals?: Proposal[];
    /**
     * La misión llegó al objetivo pero no había nada que robar o sabotear (no se puede saber al
     * encargarla: las tecnologías y edificios ajenos no se ven). Cuenta como fracaso.
     */
    nothingFound?: true;
  };
}

export type Aspect = 'military' | 'territorial' | 'economic' | 'geopolitical';
export type Dimension = 'strength' | 'social' | 'supply';
/** Matriz de indicadores: cada celda de 0 a 100. */
export type Matrix = Record<Aspect, Record<Dimension, number>>;

export interface Indicators {
  matrix: Matrix;
  /** Media ponderada de las 3 celdas de cada aspecto. */
  aspects: Record<Aspect, number>;
  /** Media ponderada de los 4 aspectos. */
  total: number;
  /** Resultado frente a lo esperado: 100 = cumple sus expectativas. */
  relative: number;
}

export interface DailyRecord {
  day: number;
  matrix: Matrix;
  total: number;
  relative: number;
}

export interface Baseline {
  /** Poder de sus ejércitos: coste ponderado de sus unidades por su fracción de vida. */
  armyPower: number;
  provinces: number;
  population: number;
  /** Producción potencial por tick, ponderada por RESOURCE_WEIGHTS. */
  production: number;
}

export interface WarStats {
  combatsWon: number;
  combatsLost: number;
  /** Fuerza (hp) perdida en combate en toda la partida. */
  hpLost: number;
  /** Pendiente de aplicar al apoyo de la población (cansancio de guerra); se vacía cada tick. */
  pendingHpLost: number;
  pendingVictories: number;
}

export interface AidRecord {
  tick: number;
  /** La otra nación: destino si es un envío, origen si es una recepción. */
  nationId: NationId;
  resources: Partial<Resources>;
}

/** Recursos en camino a una nación aliada. */
export interface Shipment {
  id: string;
  from: NationId;
  to: NationId;
  resources: Partial<Resources>;
  arrivesAt: number;
}

export interface GameResult {
  tick: number;
  reason: 'time' | 'capitals' | 'allAllied';
  /** Coaliciones (grupos de naciones vivas conectados por alianzas) y su puntuación relativa media. */
  coalitions: { nations: NationId[]; score: number }[];
  /** Coalición ganadora y su mejor jugador (la nación jugable de más puntuación relativa). */
  winners: NationId[];
  best: NationId | null;
  /**
   * Ranking de jugadores (solo naciones jugables): las vivas por puntuación relativa; después, las
   * eliminadas (la última eliminada antes).
   */
  ranking: { nationId: NationId; relative: number; total: number; eliminated: boolean }[];
}

export type ActionId = string;

/**
 * Datos propios de cada tipo de acción. Cada sistema nuevo añade aquí su tipo y sus datos
 * (por ejemplo `build: { building: BuildingType }`), su definición en data/actions.ts y su
 * manejador en actions/handlers.ts.
 */
export interface ActionPayloads {
  noop: Record<string, never>;
  /** Construye el edificio o lo sube un nivel. */
  build: { building: BuildingType };
  recruit: { unit: UnitType; count: number };
  research: { tech: TechId };
  /** Revela el detalle de una provincia y de sus ejércitos durante un tiempo. */
  reconnaissance: { province: ProvinceId };
  /** Sube un nivel la infraestructura de la provincia. */
  buildInfrastructure: Record<string, never>;
  /** Misión de espionaje contra otra nación; `province` solo la usan las misiones que la piden. */
  spyMission: { mission: SpyMissionType; target: NationId; province?: ProvinceId };
}
export type ActionType = keyof ActionPayloads;

export interface ActionOf<K extends ActionType> {
  id: ActionId;
  nationId: NationId;
  type: K;
  /** Provincia objetivo; null en las acciones de la cola global (investigación). */
  provinceId: ProvinceId | null;
  totalTicks: number;
  remainingTicks: number;
  /** Lo pagado al encolar; la base de la devolución al cancelar. */
  paid: Partial<Resources>;
  data: ActionPayloads[K];
}
export type Action = { [K in ActionType]: ActionOf<K> }[ActionType];

/** Colas de una nación. Solo avanza la primera acción de cada cola. */
export interface NationQueues {
  /** Cola global de investigación. */
  research: Action[];
  /** Cola global de inteligencia (reconocimiento y espionaje). */
  intel: Action[];
  /** Una cola por provincia (construcción y reclutamiento). Sin entrada = cola vacía. */
  provinces: Partial<Record<ProvinceId, Action[]>>;
}

export interface Neighbor {
  id: ProvinceId;
  distanceKm: number;
}

export interface Province {
  id: ProvinceId;
  name: string;
  owner: NationId | null;
  terrain: Terrain;
  neighbors: Neighbor[];
  /** Rutas marítimas a otras provincias (solo se usan con puerto en ambos extremos). */
  seaRoutes: Neighbor[];
  /** 0-3: da la capacidad de transporte y el coste de paso del suministro (data/supply.ts). */
  infrastructure: number;
  /**
   * Reserva del depósito (null si no hay depósito). `connected`: si en el último tick estaba
   * conectado con una capital (solo entonces se rellena).
   */
  depot: { reserve: number; connected: boolean } | null;
  /** Población en miles de habitantes. */
  population: number;
  /** Nivel de cada edificio (sin entrada: no existe). */
  buildings: Partial<Record<BuildingType, number>>;
  center: Point;
  polygon: Point[];
  /**
   * Combate en curso (null si no lo hay). `fortune`: factor de daño de cada nación que combate,
   * sorteado al entrar en el combate y fijo hasta que termina. Sus claves son los participantes.
   */
  combat: { fortune: Partial<Record<NationId, number>> } | null;
  /** Ocupación en curso: quién la está tomando y cuántos ticks lleva. */
  capture: { by: NationId; ticks: number } | null;
  /** 0-100. Con poca estabilidad la provincia produce menos. */
  stability: number;
  /** 0-100. Apoyo de la población a su dueño. */
  support: number;
}

export interface Unit {
  type: UnitType;
  /** hp actual. */
  strength: number;
}

export interface Army {
  id: ArmyId;
  owner: NationId;
  province: ProvinceId;
  /** Provincias que faltan por recorrer; la primera es el siguiente paso. */
  path: ProvinceId[];
  /** Km recorridos hacia path[0]. */
  progressKm: number;
  units: Unit[];
  formation: Formation;
  posture: Posture;
  /** 0-100 */
  morale: number;
  /** 0-100 */
  supply: number;
  /** 0-1: cuánto efecto tiene la formación atrincherada (sube mientras está quieto). */
  entrenchment: number;
  /** En retirada: no hace daño ni cuenta para el combate; `ticks` desde que empezó. */
  retreat: { ticks: number } | null;
}

export interface GameState {
  tick: number;
  /** Estado del generador aleatorio con semilla. */
  rng: number;
  nations: Record<NationId, Nation>;
  provinces: Record<ProvinceId, Province>;
  armies: Record<ArmyId, Army>;
  /** Contador para los ids generados (acciones a1, propuestas p2, ejércitos army-3...). */
  nextId: number;
  diplomacy: Diplomacy;
  config: GameConfig;
  shipments: Shipment[];
  /** Resultado al terminar la partida; mientras sea null la partida sigue. */
  result: GameResult | null;
}

export interface GameConfig {
  /** Tick en el que termina la partida por tiempo. */
  maxTick: number;
}

/** Clave de un par de naciones, simétrica: los dos ids ordenados y unidos por "|". */
export type PairKey = string;

export type Treaty = 'peace' | 'alliance' | 'armistice' | 'switchSide';

export type Proposal =
  | {
      id: ProposalId;
      treaty: 'peace' | 'alliance' | 'armistice';
      from: NationId;
      to: NationId;
      expiresAt: number;
    }
  | {
      id: ProposalId;
      treaty: 'switchSide';
      from: NationId;
      /** Bando al que quiere pasarse; deciden sus miembros por mayoría. */
      side: Side;
      expiresAt: number;
      accepted: NationId[];
      rejected: NationId[];
    };

export interface Diplomacy {
  /** Relación de cada par de naciones (una entrada por par). */
  relations: Record<PairKey, Relation>;
  /** Armisticios en vigor: tick en el que terminan. La relación es 'peace' mientras duran. */
  armistices: Record<PairKey, number>;
  /** Tick en que terminó (o se rompió) el último armisticio de cada par. */
  armisticeEnded: Record<PairKey, number>;
  proposals: Record<ProposalId, Proposal>;
}

export type ArmyOrder =
  | { type: 'move'; armyId: ArmyId; to: ProvinceId }
  | { type: 'setFormation'; armyId: ArmyId; formation: Formation }
  | { type: 'setPosture'; armyId: ArmyId; posture: Posture }
  | { type: 'stop'; armyId: ArmyId }
  /** Sin destino: la provincia propia vecina más cercana sin enemigos. */
  | { type: 'retreat'; armyId: ArmyId; to?: ProvinceId }
  /** Une `otherArmyId` a `armyId` (el que recibe conserva formación y postura). */
  | { type: 'mergeArmies'; armyId: ArmyId; otherArmyId: ArmyId }
  /** Separa las unidades de esas posiciones (índices de `units`) en un ejército nuevo. */
  | { type: 'splitArmy'; armyId: ArmyId; unitIndexes: number[] };

/** Encola una acción. `provinceId` es obligatorio en los tipos de cola por provincia. */
export interface QueueActionOrderOf<K extends ActionType> {
  type: 'queueAction';
  actionType: K;
  provinceId?: ProvinceId;
  data: ActionPayloads[K];
}
export type QueueActionOrder = { [K in ActionType]: QueueActionOrderOf<K> }[ActionType];

export type DiplomacyOrder =
  /** Inmediata. Si eran aliadas, primero se rompe la alianza. */
  | { type: 'declareWar'; target: NationId }
  | { type: 'proposeTreaty'; treaty: 'peace' | 'alliance' | 'armistice'; target: NationId }
  /** Propone a un bando pasarse a él. */
  | { type: 'proposeTreaty'; treaty: 'switchSide'; side: Side }
  | { type: 'respondTreaty'; proposalId: ProposalId; accept: boolean };

export type Order =
  | ArmyOrder
  | QueueActionOrder
  | { type: 'cancelAction'; actionId: ActionId }
  | DiplomacyOrder
  /** Envía recursos a una nación aliada; llegan tras AID.deliveryTicks. */
  | { type: 'sendResources'; target: NationId; resources: Partial<Resources> };

export interface NationOrder {
  nationId: NationId;
  order: Order;
}

export type ValidationResult = { ok: true } | { ok: false; reason: string };

export type GameEvent =
  | { type: 'orderRejected'; tick: number; nationId: NationId; order: Order; reason: string }
  | {
      type: 'armyArrived';
      tick: number;
      armyId: ArmyId;
      nationId: NationId;
      provinceId: ProvinceId;
    }
  | {
      type: 'armyRetreating';
      tick: number;
      armyId: ArmyId;
      nationId: NationId;
      from: ProvinceId;
      to: ProvinceId;
    }
  | {
      type: 'armySurrendered' | 'armyDestroyed' | 'armyOutOfSupply';
      tick: number;
      armyId: ArmyId;
      nationId: NationId;
      provinceId: ProvinceId;
    }
  | { type: 'combatStarted'; tick: number; provinceId: ProvinceId; nationIds: NationId[] }
  | {
      type: 'combatEnded';
      tick: number;
      provinceId: ProvinceId;
      /** Naciones que siguen combatiendo al terminar (vacío si no queda nadie). */ winners: NationId[];
    }
  | {
      type: 'provinceConquered';
      tick: number;
      provinceId: ProvinceId;
      from: NationId | null;
      to: NationId;
    }
  | {
      type: 'actionCompleted';
      tick: number;
      actionId: ActionId;
      nationId: NationId;
      actionType: ActionType;
      provinceId: ProvinceId | null;
    }
  | {
      /** La provincia dejó de ser de la nación: su cola se pierde sin devolución. */
      type: 'actionsCancelled';
      tick: number;
      nationId: NationId;
      provinceId: ProvinceId;
      actionIds: ActionId[];
    }
  | {
      type: 'buildingCompleted';
      tick: number;
      nationId: NationId;
      provinceId: ProvinceId;
      building: BuildingType;
      level: number;
    }
  | {
      type: 'unitsRecruited';
      tick: number;
      nationId: NationId;
      provinceId: ProvinceId;
      armyId: ArmyId;
      unit: UnitType;
      count: number;
    }
  | { type: 'techResearched'; tick: number; nationId: NationId; tech: TechId }
  | { type: 'warDeclared'; tick: number; by: NationId; target: NationId }
  | { type: 'treatyProposed'; tick: number; proposal: Proposal }
  | { type: 'treatySigned'; tick: number; treaty: Treaty; nations: NationId[] }
  | {
      type: 'treatyRejected' | 'proposalExpired';
      tick: number;
      proposalId: ProposalId;
      /** La propuesta (ya borrada del estado): sirve para saber a quién incumbe el evento. */
      proposal: Proposal;
    }
  | { type: 'sideSwitched'; tick: number; nationId: NationId; from: Side; to: Side }
  | { type: 'armisticeEnded'; tick: number; nations: NationId[] }
  | {
      /**
       * Alianza rota: al declarar la guerra a un aliado de su aliado (`war`) o al cambiar de bando
       * a uno aliado con sus enemigos (`switchSide`). Pasan a estar en paz.
       */
      type: 'allianceBroken';
      tick: number;
      nations: NationId[];
      reason: 'war' | 'switchSide';
    }
  | {
      /** Un cambio de relación afectó a su ruta o a la provincia donde está. */
      type: 'armyRerouted';
      tick: number;
      armyId: ArmyId;
      nationId: NationId;
      result: 'rerouted' | 'stopped' | 'withdrawing' | 'stranded';
    }
  | {
      type: 'resourcesSent' | 'resourcesDelivered' | 'shipmentLost';
      tick: number;
      shipmentId: string;
      from: NationId;
      to: NationId;
      resources: Partial<Resources>;
    }
  | { type: 'nationEliminated'; tick: number; nationId: NationId }
  | {
      type: 'intelReport';
      tick: number;
      nationId: NationId;
      reportId: string;
      kind: IntelReport['kind'];
      success: boolean;
    }
  | {
      /** Para el objetivo: quién le espiaba y con qué misión. */
      type: 'spyDiscovered';
      tick: number;
      spy: NationId;
      target: NationId;
      mission: SpyMissionType;
    }
  | {
      type: 'infrastructureImproved';
      tick: number;
      nationId: NationId;
      provinceId: ProvinceId;
      level: number;
    }
  | {
      /** El depósito se ha vaciado, o ha dejado de estar conectado con una capital. */
      type: 'depotEmpty' | 'depotIsolated';
      tick: number;
      nationId: NationId;
      provinceId: ProvinceId;
    }
  | { type: 'gameEnded'; tick: number; result: GameResult };

/** Datos de partida. Las conexiones se declaran una vez y createGame las hace simétricas. */
export interface Scenario {
  /** `playable` es opcional: sin indicar, la nación es jugable. */
  nations: (Pick<
    Nation,
    'id' | 'name' | 'side' | 'capitals' | 'resources' | 'techs' | 'expectations'
  > & { playable?: boolean })[];
  provinces: Omit<
    Province,
    'neighbors' | 'seaRoutes' | 'depot' | 'combat' | 'capture' | 'stability' | 'support'
  >[];
  connections: [ProvinceId, ProvinceId, number][];
  /** Rutas marítimas entre provincias costeras, con su distancia en km. */
  seaRoutes: [ProvinceId, ProvinceId, number][];
  armies: { id: ArmyId; owner: NationId; province: ProvinceId; units: UnitType[] }[];
  /** Acciones ya en cola al empezar la partida (ya pagadas: no cuestan nada). */
  actions: { nationId: NationId; order: QueueActionOrder }[];
}
