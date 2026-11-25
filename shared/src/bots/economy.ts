import { BUILDINGS } from '../data/buildings';
import { RULES } from '../data/rules';
import { SUPPLY } from '../data/supply';
import { TECHS } from '../data/techs';
import { buildingCost, unitCost, unitStats } from '../techs';
import type { BuildingType, ProvinceId, Resources, UnitType } from '../types';
import type { ProvinceView } from '../view';
import {
  affordable,
  queueHasRoom,
  queueLength,
  queueOrder,
  unitsOf,
  type BotContext,
} from './context';
import type { Situation } from './situation';

/** Huecos de cada cola de provincia que la construcción deja libres para reclutar. */
const BUILD_QUEUE_LIMIT = 2;
const RECRUIT_QUEUE_LIMIT = 3;

// ---------------------------------------------------------------- construcción

function queuedBuilds(ctx: BotContext, provinceId: ProvinceId, building: BuildingType): number {
  const existing = (ctx.nation.queues.provinces[provinceId] ?? []).filter(
    (action) => action.type === 'build' && action.data.building === building,
  ).length;
  const added = (ctx.queuedBuildings.get(provinceId) ?? []).filter((b) => b === building).length;
  return existing + added;
}

/** Nivel que alcanzaría la próxima construcción (como lo calcula el servidor). */
function nextLevel(ctx: BotContext, province: ProvinceView, building: BuildingType): number {
  return (province.buildings?.[building] ?? 0) + queuedBuilds(ctx, province.id, building) + 1;
}

/** Hay (o habrá) uno en otra provincia propia. */
function existsElsewhere(ctx: BotContext, provinceId: ProvinceId, building: BuildingType): boolean {
  return Object.values(ctx.view.provinces).some(
    (p) =>
      p.id !== provinceId &&
      ((p.owner === ctx.me && (p.buildings?.[building] ?? 0) > 0) ||
        queuedBuilds(ctx, p.id, building) > 0),
  );
}

/** Coste de construir el edificio, o null si el servidor lo rechazaría. */
function buildCost(
  ctx: BotContext,
  province: ProvinceView,
  building: BuildingType,
): Partial<Resources> | null {
  const def = BUILDINGS[building];
  if (province.owner !== ctx.me) return null;
  if (def.requiresTech && !ctx.nation.techs.includes(def.requiresTech)) return null;
  const level = nextLevel(ctx, province, building);
  if (level > def.levels.length) return null;
  if (def.capitalOnly && !ctx.nation.capitals.includes(province.id)) return null;
  if (def.requiresSeaRoute && province.seaRoutes.length === 0) return null;
  if (def.onePerNation && existsElsewhere(ctx, province.id, building)) return null;
  return buildingCost(ctx.nation.techs, building, level) ?? null;
}

function infrastructureCost(ctx: BotContext, province: ProvinceView): Partial<Resources> | null {
  if (province.owner !== ctx.me || province.infrastructure === null) return null;
  const queued =
    (ctx.nation.queues.provinces[province.id] ?? []).filter((a) => a.type === 'buildInfrastructure')
      .length +
    (ctx.queued.get(province.id) ?? []).filter((t) => t === 'buildInfrastructure').length;
  return SUPPLY.build[province.infrastructure + queued]?.cost ?? null;
}

interface Candidate {
  province: ProvinceView;
  building: BuildingType | 'infrastructure';
  score: number;
}

/** Puntuación de cada construcción posible: pesos de la personalidad por lo que hace falta. */
function candidates(ctx: BotContext, situation: Situation): Candidate[] {
  const w = ctx.params.buildWeights;
  const result: Candidate[] = [];
  const hasBarracks = situation.ownProvinces.some(
    (p) => (p.buildings?.barracks ?? 0) > 0 || queuedBuilds(ctx, p.id, 'barracks') > 0,
  );
  for (const province of situation.ownProvinces) {
    const capital = ctx.nation.capitals.includes(province.id);
    const front = situation.front.has(province.id);
    const threatened = situation.threat.has(province.id);
    const level = (b: BuildingType) => nextLevel(ctx, province, b);
    const push = (building: Candidate['building'], score: number) => {
      if (score > 0) result.push({ province, building, score });
    };
    const safety = threatened ? 0.3 : 1;
    push(
      'factory',
      (w.factory * safety * (province.terrain === 'city' ? 1.5 : 1)) / level('factory'),
    );
    if (capital) {
      push('barracks', hasBarracks ? (w.barracks * 0.5) / level('barracks') : w.barracks * 5);
      push('intelligenceOffice', w.intelligenceOffice / level('intelligenceOffice'));
    }
    if (front || threatened) {
      push(
        'fortification',
        (w.fortification * (capital ? 2 : 1) * (threatened ? 2 : 1)) / level('fortification'),
      );
      const supply = ctx.view.supply.provinces[province.id];
      if (!capital && (!supply || supply.cost >= 1.5)) push('depot', w.depot / level('depot'));
    }
    if (province.seaRoutes.length > 0) push('port', w.port / level('port'));
    const infra = province.infrastructure ?? 3;
    if (infra < SUPPLY.build.length && (front || capital)) {
      push('infrastructure', (w.infrastructure * (front ? 1.5 : 0.5) * (3 - infra)) / 3);
    }
  }
  return result;
}

/** Economía: construye o mejora edificios, infraestructura y depósitos si hay recursos. */
export function build(ctx: BotContext, situation: Situation): void {
  const options = candidates(ctx, situation)
    .map((c) => ({ ...c, score: c.score * (0.75 + 0.5 * ctx.random()) }))
    .sort((a, b) => b.score - a.score);
  let built = 0;
  for (const option of options) {
    if (built >= ctx.params.buildsPerThink) return;
    const { province, building } = option;
    if (province.combat !== null || !queueHasRoom(ctx, province.id, BUILD_QUEUE_LIMIT)) continue;
    const cost =
      building === 'infrastructure'
        ? infrastructureCost(ctx, province)
        : buildCost(ctx, province, building);
    if (!cost || !affordable(ctx, 'economy', cost)) continue;
    queueOrder(
      ctx,
      'economy',
      building === 'infrastructure'
        ? {
            type: 'queueAction',
            actionType: 'buildInfrastructure',
            provinceId: province.id,
            data: {},
          }
        : { type: 'queueAction', actionType: 'build', provinceId: province.id, data: { building } },
      cost,
    );
    built++;
  }
}

// ---------------------------------------------------------------- investigación

/** Investigación: la primera tecnología disponible y asequible de su orden de preferencia. */
export function research(ctx: BotContext): void {
  if (queueLength(ctx, 'research') > 0) return;
  const queued = ctx.nation.queues.research.map((a) =>
    a.type === 'research' ? a.data.tech : null,
  );
  const tech = ctx.params.techOrder.find(
    (t) =>
      !ctx.nation.techs.includes(t) &&
      !queued.includes(t) &&
      TECHS[t].requires.every((r) => ctx.nation.techs.includes(r)) &&
      affordable(ctx, 'research', TECHS[t].cost),
  );
  if (!tech) return;
  queueOrder(
    ctx,
    'research',
    { type: 'queueAction', actionType: 'research', data: { tech } },
    TECHS[tech].cost,
  );
}

// ---------------------------------------------------------------- reclutamiento

type MixType = keyof BotContext['params']['unitMix'];

function mixTypeOf(unit: UnitType): MixType {
  return unit === 'mediumArmor' ? 'armor' : unit;
}

function times(cost: Partial<Resources>, count: number): Partial<Resources> {
  const total: Partial<Resources> = {};
  for (const [resource, amount] of Object.entries(cost) as [keyof Resources, number][]) {
    if (amount) total[resource] = amount * count;
  }
  return total;
}

const UPKEEP_RESOURCES = ['food', 'oil', 'money', 'manpower', 'steel'] as const;

/**
 * El balance con las unidades nuevas (y las que ya están en cola, `pending`) se puede sostener
 * `sustainTicks` con lo que queda de cada recurso.
 */
function sustainable(
  ctx: BotContext,
  pending: Partial<Resources>,
  unit: UnitType,
  count: number,
): boolean {
  const upkeep = unitStats(ctx.nation.techs, unit).upkeep;
  return UPKEEP_RESOURCES.every((resource) => {
    const extra = (upkeep[resource] ?? 0) * count;
    if (extra === 0) return true;
    const balance = ctx.nation.economy.balance[resource] - (pending[resource] ?? 0) - extra;
    return balance >= -ctx.budget[resource] / ctx.params.sustainTicks;
  });
}

function addUpkeep(
  ctx: BotContext,
  pending: Partial<Resources>,
  unit: UnitType,
  count: number,
): void {
  const upkeep = unitStats(ctx.nation.techs, unit).upkeep;
  for (const resource of UPKEEP_RESOURCES) {
    pending[resource] = (pending[resource] ?? 0) + (upkeep[resource] ?? 0) * count;
  }
}

/**
 * Reclutamiento: mantiene un ejército proporcional a su territorio (y sostenible con su
 * economía), con la mezcla de tipos de su personalidad.
 */
export function recruit(ctx: BotContext, situation: Situation): void {
  const counts: Record<MixType, number> = { infantry: 0, armor: 0, artillery: 0 };
  const pending: Partial<Resources> = {};
  for (const army of situation.own) {
    for (const unit of unitsOf(army) ?? []) counts[mixTypeOf(unit.type)]++;
  }
  for (const queue of Object.values(ctx.nation.queues.provinces)) {
    for (const action of queue ?? []) {
      if (action.type !== 'recruit') continue;
      counts[mixTypeOf(action.data.unit)] += action.data.count;
      addUpkeep(ctx, pending, action.data.unit, action.data.count);
    }
  }
  // Con dinero de sobra quiere más ejército (lo limita después lo que pueda mantener).
  const wealth = 1 + Math.min(1, ctx.budget.money / 4000);
  const target =
    (ctx.params.baseUnits + ctx.params.unitsPerProvince * situation.ownProvinces.length) * wealth;
  const barracks = situation.ownProvinces
    .filter((p) => (p.buildings?.barracks ?? 0) > 0 && p.combat === null)
    .sort((a, b) => queueLength(ctx, a.id) - queueLength(ctx, b.id) || (a.id < b.id ? -1 : 1));

  for (const province of barracks) {
    const total = counts.infantry + counts.armor + counts.artillery;
    if (total >= target) return;
    if (!queueHasRoom(ctx, province.id, RECRUIT_QUEUE_LIMIT)) continue;
    // El tipo que más falta respecto a la mezcla deseada, y si no se puede, los siguientes.
    const order = (Object.keys(counts) as MixType[]).sort(
      (a, b) =>
        counts[a] / (total + 1) -
        ctx.params.unitMix[a] -
        (counts[b] / (total + 1) - ctx.params.unitMix[b]),
    );
    for (const type of order) {
      const unit: UnitType =
        type === 'armor' && ctx.nation.techs.includes('mediumTank') ? 'mediumArmor' : type;
      let count = Math.min(RULES.maxRecruitBatch, Math.ceil(target - total));
      const cost = (n: number) => times(unitCost(ctx.nation.techs, unit), n);
      while (
        count > 0 &&
        !(affordable(ctx, 'army', cost(count)) && sustainable(ctx, pending, unit, count))
      ) {
        count--;
      }
      if (count === 0) continue;
      queueOrder(
        ctx,
        'army',
        {
          type: 'queueAction',
          actionType: 'recruit',
          provinceId: province.id,
          data: { unit, count },
        },
        cost(count),
      );
      counts[type] += count;
      addUpkeep(ctx, pending, unit, count);
      break;
    }
  }
}
