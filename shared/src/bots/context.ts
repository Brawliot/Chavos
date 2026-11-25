import { ACTION_TYPES } from '../data/actions';
import { RESOURCES, RESOURCE_WEIGHTS, RULES, TERRAIN } from '../data/rules';
import { UNIT_TYPES } from '../data/units';
import { canAfford } from '../economy';
import { pairKey } from '../relations';
import type {
  Action,
  ArmyId,
  NationId,
  Order,
  ProvinceId,
  QueueActionOrder,
  Relation,
  Resources,
  UnitType,
} from '../types';
import type { ArmyView, GameView, NationView, ProvinceView } from '../view';
import type { BotMemory } from './memory';
import type { BotParams, BudgetShare } from './params';

/**
 * Estado de una decisión del bot: la vista que recibe (lo único que conoce de la partida) y lo
 * que ya ha decidido en esta misma decisión. Las órdenes se validan en el servidor una tras otra,
 * así que el bot lleva la cuenta de lo que cada orden cambia (recursos, colas, ejércitos) para
 * que la siguiente siga siendo válida.
 */
export interface BotContext {
  view: GameView;
  me: NationId;
  nation: OwnNation;
  params: BotParams;
  random: () => number;
  orders: Order[];
  /** Recursos tras las órdenes ya emitidas (se restan igual que en el servidor). */
  budget: Resources;
  /** Lo que aún puede gastar cada parte del presupuesto. */
  shares: Record<BudgetShare, Resources>;
  /** Acciones encoladas en esta decisión, por cola (id de provincia, 'research' o 'intel'). */
  queued: Map<string, Action['type'][]>;
  /** Edificios encolados en esta decisión, por provincia. */
  queuedBuildings: Map<ProvinceId, string[]>;
  /** Ejércitos que ya tienen orden de movimiento, retirada o unión en esta decisión. */
  busy: Set<ArmyId>;
  /** Ejércitos que han dejado de existir (unidos a otro). */
  gone: Set<ArmyId>;
  /** Destino de los movimientos ordenados en esta decisión. */
  moves: Map<ArmyId, ProvinceId>;
  /**
   * Una orden diplomática puede cambiar relaciones y rutas (y retirar ejércitos): después de
   * una, el bot no da más órdenes militares ni diplomáticas en esta decisión.
   */
  relationsChanged: boolean;
  /** Memoria entre decisiones (propuestas rechazadas). */
  memory: BotMemory;
}

/** La nación propia tal como la ve: sus campos privados no son null. */
export type OwnNation = NationView & {
  [
    K in 'resources' | 'queues' | 'economy' | 'techs' | 'indicators' | 'baseline' | 'aid'
  ]-?: NonNullable<NationView[K]>;
} & { intelReports: NonNullable<NationView['intelReports']> };

export function ownNation(view: GameView): OwnNation {
  const nation = view.nations[view.nationId];
  if (
    !nation ||
    !nation.resources ||
    !nation.queues ||
    !nation.economy ||
    !nation.techs ||
    !nation.indicators ||
    !nation.baseline ||
    !nation.aid ||
    !nation.intelReports
  ) {
    throw new Error('La vista no es de una nación propia');
  }
  return nation as OwnNation;
}

/** Generador determinista (mulberry32) a partir de un texto: misma vista, mismas decisiones. */
export function seededRandom(seedText: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 16777619);
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- presupuesto

function scaled(resources: Resources, factor: number): Resources {
  const result = { ...resources };
  for (const resource of RESOURCES) result[resource] = Math.max(0, resources[resource] * factor);
  return result;
}

/** Reserva de cada recurso: los gastos de `reserveTicks` ticks más un mínimo. */
export function reserveOf(nation: OwnNation, params: BotParams): Resources {
  const reserve = { ...nation.resources };
  for (const resource of RESOURCES) {
    reserve[resource] =
      params.reserveFloor + nation.economy.expenses[resource] * params.reserveTicks;
  }
  return reserve;
}

export function createShares(nation: OwnNation, params: BotParams): Record<BudgetShare, Resources> {
  const reserve = reserveOf(nation, params);
  const spare = { ...nation.resources };
  for (const resource of RESOURCES) {
    spare[resource] = Math.max(0, nation.resources[resource] - reserve[resource]);
  }
  return {
    economy: scaled(spare, params.shares.economy),
    army: scaled(spare, params.shares.army),
    research: scaled(spare, params.shares.research),
    intel: scaled(spare, params.shares.intel),
    aid: scaled(spare, params.shares.aid),
  };
}

export function affordable(ctx: BotContext, share: BudgetShare, cost: Partial<Resources>): boolean {
  return canAfford(ctx.budget, cost) && canAfford(ctx.shares[share], cost);
}

/** Resta un coste como lo hace el servidor (mismo orden de operaciones: mismo resultado exacto). */
export function pay(ctx: BotContext, share: BudgetShare, cost: Partial<Resources>): void {
  for (const resource of RESOURCES) {
    ctx.budget[resource] -= cost[resource] ?? 0;
    ctx.shares[share][resource] -= cost[resource] ?? 0;
  }
}

/** Coste ponderado (para comparar costes de recursos distintos). */
export function weighted(cost: Partial<Resources>): number {
  return RESOURCES.reduce((sum, r) => sum + (cost[r] ?? 0) * RESOURCE_WEIGHTS[r], 0);
}

// ---------------------------------------------------------------- colas

function queueKey(order: QueueActionOrder): string {
  const queue = ACTION_TYPES[order.actionType].queue;
  return queue === 'province' ? (order.provinceId ?? '') : queue;
}

/** Longitud de una cola contando lo encolado en esta decisión. */
export function queueLength(ctx: BotContext, key: string): number {
  const queues = ctx.nation.queues;
  const existing =
    key === 'research' || key === 'intel' ? queues[key] : (queues.provinces[key] ?? []);
  return existing.length + (ctx.queued.get(key)?.length ?? 0);
}

export function queueHasRoom(
  ctx: BotContext,
  key: string,
  limit: number = RULES.actionQueueLimit,
): boolean {
  return queueLength(ctx, key) < Math.min(limit, RULES.actionQueueLimit);
}

/** Encola una acción ya comprobada: la anota, la paga y la añade a las órdenes. */
export function queueOrder(
  ctx: BotContext,
  share: BudgetShare,
  order: QueueActionOrder,
  cost: Partial<Resources>,
): void {
  const key = queueKey(order);
  ctx.queued.set(key, [...(ctx.queued.get(key) ?? []), order.actionType]);
  if (order.actionType === 'build' && order.provinceId) {
    const list = ctx.queuedBuildings.get(order.provinceId) ?? [];
    ctx.queuedBuildings.set(order.provinceId, [...list, order.data.building]);
  }
  pay(ctx, share, cost);
  ctx.orders.push(order);
}

// ---------------------------------------------------------------- relaciones (públicas)

export function relationIn(view: GameView, a: NationId, b: NationId): Relation {
  if (a === b) return 'alliance';
  return view.diplomacy.relations[pairKey(a, b)] ?? 'peace';
}

export function atWarIn(view: GameView, a: NationId, b: NationId): boolean {
  return relationIn(view, a, b) === 'war';
}

export function alliedIn(view: GameView, a: NationId, b: NationId): boolean {
  return relationIn(view, a, b) === 'alliance';
}

export function armisticeIn(view: GameView, a: NationId, b: NationId): boolean {
  return view.diplomacy.armistices[pairKey(a, b)] !== undefined;
}

export function aliveNations(view: GameView): NationView[] {
  return Object.values(view.nations).filter((n) => n.eliminatedAt === null);
}

export function friendlyProvince(view: GameView, province: ProvinceView): boolean {
  return province.owner !== null && alliedIn(view, view.nationId, province.owner);
}

/** Provincia que se puede conquistar: sin dueño o de una nación en guerra con la propia. */
export function hostileProvince(view: GameView, province: ProvinceView): boolean {
  return province.owner === null || atWarIn(view, view.nationId, province.owner);
}

/** Igual que canEnter del motor, con lo público de la vista. */
export function canEnterIn(view: GameView, province: ProvinceView): boolean {
  if (!TERRAIN[province.terrain].passable) return false;
  return province.owner === null || relationIn(view, view.nationId, province.owner) !== 'peace';
}

export function provinceOf(view: GameView, id: ProvinceId): ProvinceView {
  const province = view.provinces[id];
  if (!province) throw new Error(`Provincia desconocida: ${id}`);
  return province;
}

/**
 * Distancia por carretera (km) desde `from` a cada provincia alcanzable por un ejército propio
 * (Dijkstra, con las mismas provincias transitables que el motor).
 */
export function reachable(view: GameView, from: ProvinceId): Map<ProvinceId, number> {
  const dist = new Map<ProvinceId, number>([[from, 0]]);
  const done = new Set<ProvinceId>();
  for (;;) {
    let current: ProvinceId | null = null;
    for (const [id, km] of dist) {
      if (!done.has(id) && (current === null || km < (dist.get(current) ?? Infinity))) current = id;
    }
    if (current === null) return dist;
    done.add(current);
    const here = dist.get(current) ?? 0;
    for (const n of provinceOf(view, current).neighbors) {
      if (done.has(n.id) || !canEnterIn(view, provinceOf(view, n.id))) continue;
      if (here + n.distanceKm < (dist.get(n.id) ?? Infinity)) dist.set(n.id, here + n.distanceKm);
    }
  }
}

// ---------------------------------------------------------------- poder de los ejércitos

/** Valor de una unidad a plena fuerza: su coste ponderado (el juego está equilibrado por coste). */
export const UNIT_VALUE: Record<UnitType, number> = {
  infantry: weighted(UNIT_TYPES.infantry.cost),
  armor: weighted(UNIT_TYPES.armor.cost),
  artillery: weighted(UNIT_TYPES.artillery.cost),
  mediumArmor: weighted(UNIT_TYPES.mediumArmor.cost),
};

/** Unidades que se suponen en un ejército ajeno visto sin detalle. */
const UNITS_BY_SIZE = { small: 2, medium: 6, large: 11 } as const;

export function unitsOf(army: ArmyView): { type: UnitType; strength: number }[] | null {
  return army.full?.units ?? army.detail?.units ?? null;
}

export function armyPower(army: ArmyView): number {
  const units = unitsOf(army);
  if (!units) return UNITS_BY_SIZE[army.size] * UNIT_VALUE[army.mainType];
  return units.reduce(
    (sum, unit) => sum + (UNIT_VALUE[unit.type] * unit.strength) / UNIT_TYPES[unit.type].hp,
    0,
  );
}

export function unitCount(army: ArmyView): number {
  return unitsOf(army)?.length ?? UNITS_BY_SIZE[army.size];
}
