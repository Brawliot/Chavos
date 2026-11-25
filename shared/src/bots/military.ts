import { INTEL } from '../data/intel';
import { TERRAIN } from '../data/rules';
import type { ArmyId, Formation, Posture, ProvinceId } from '../types';
import type { ArmyView, GameView, ProvinceView } from '../view';
import {
  affordable,
  armyPower,
  canEnterIn,
  friendlyProvince,
  hostileProvince,
  provinceOf,
  queueHasRoom,
  queueOrder,
  reachable,
  unitCount,
  unitsOf,
  type BotContext,
} from './context';
import { defenseMultiplier, type Situation } from './situation';

/** Un ejército propio con lo que el bot necesita saber de él en esta decisión. */
interface Force {
  army: ArmyView;
  id: ArmyId;
  province: ProvinceId;
  power: number;
  units: number;
  /** Distancia por carretera a cada provincia alcanzable. */
  reach: Map<ProvinceId, number>;
}

function fullOf(army: ArmyView) {
  const full = army.full;
  if (!full) throw new Error(`El ejército ${army.id} no es propio`);
  return full;
}

function inCombat(view: GameView, provinceId: ProvinceId): boolean {
  return provinceOf(view, provinceId).combat !== null;
}

function forcesOf(ctx: BotContext, situation: Situation): Force[] {
  return situation.own.map((army) => ({
    army,
    id: army.id,
    province: army.province,
    power: armyPower(army),
    units: unitCount(army),
    reach: reachable(ctx.view, army.province),
  }));
}

/** Quieto, sin combate, sin retirada y sin orden en esta decisión. */
function idle(ctx: BotContext, force: Force): boolean {
  const full = fullOf(force.army);
  return (
    !ctx.busy.has(force.id) &&
    !ctx.gone.has(force.id) &&
    full.retreat === null &&
    full.path.length === 0 &&
    !inCombat(ctx.view, force.province)
  );
}

function move(ctx: BotContext, force: Force, to: ProvinceId): boolean {
  if (to === force.province || !force.reach.has(to)) return false;
  ctx.orders.push({ type: 'move', armyId: force.id, to });
  ctx.busy.add(force.id);
  ctx.moves.set(force.id, to);
  return true;
}

/** Enemigos (vistos) en una provincia. */
function enemiesAt(situation: Situation, provinceId: ProvinceId): ArmyView[] {
  return situation.enemies.filter((army) => army.province === provinceId);
}

/**
 * Puede dejar su provincia sin dejarla desprotegida. Atacar una provincia vecina (normalmente de
 * donde viene la amenaza) también cuenta como defenderla.
 */
function canLeave(
  ctx: BotContext,
  situation: Situation,
  force: Force,
  target: ProvinceId | null = null,
): boolean {
  const here = provinceOf(ctx.view, force.province);
  if (target !== null && here.neighbors.some((n) => n.id === target)) return true;
  const threat = situation.threat.get(force.province) ?? 0;
  if (threat === 0) return true;
  const remaining = (situation.friendlyPower.get(force.province) ?? 0) - force.power;
  return remaining >= threat * ctx.params.defenseRatio;
}

// ---------------------------------------------------------------- retirada

/**
 * Provincias a las que puede retirarse: propias, vecinas y sin enemigos vistos. Es un
 * subconjunto de las que acepta el servidor (que no cuenta a los enemigos que se retiran).
 */
function retreatTarget(ctx: BotContext, situation: Situation, force: Force): ProvinceId | null {
  const options = [...provinceOf(ctx.view, force.province).neighbors]
    .sort((a, b) => a.distanceKm - b.distanceKm || (a.id < b.id ? -1 : 1))
    .filter((n) => {
      const neighbor = provinceOf(ctx.view, n.id);
      return (
        neighbor.owner === ctx.me &&
        TERRAIN[neighbor.terrain].passable &&
        enemiesAt(situation, n.id).length === 0
      );
    });
  return options[0]?.id ?? null;
}

/** Retirarse si va perdiendo un combate. */
function retreatLosing(ctx: BotContext, situation: Situation, forces: Force[]): void {
  for (const force of forces) {
    const full = fullOf(force.army);
    const combat = provinceOf(ctx.view, force.province).combat;
    if (full.retreat !== null || !combat?.nations.includes(ctx.me)) continue;
    const province = provinceOf(ctx.view, force.province);
    const friendly = situation.friendlyPower.get(force.province) ?? 0;
    let enemy = situation.enemyPower.get(force.province) ?? 0;
    if (!friendlyProvince(ctx.view, province)) enemy *= defenseMultiplier(province);
    const losing =
      full.morale < ctx.params.retreatMorale || friendly < enemy * ctx.params.retreatRatio;
    if (!losing) continue;
    const to = retreatTarget(ctx, situation, force);
    if (!to) continue;
    ctx.orders.push({ type: 'retreat', armyId: force.id, to });
    ctx.busy.add(force.id);
  }
}

// ---------------------------------------------------------------- agrupar

/** Une los ejércitos quietos de una misma provincia (sin combate) en el más fuerte. */
/**
 * La guarnición de una capital (si la personalidad deja guarnición): su ejército con más
 * infantería. Los demás ejércitos de la capital pueden salir.
 */
function isGarrison(ctx: BotContext, force: Force, forces: Force[]): boolean {
  if (ctx.params.garrisonUnits === 0 || !ctx.nation.capitals.includes(force.province)) return false;
  const infantry = (f: Force) =>
    (unitsOf(f.army) ?? []).filter((u) => u.type === 'infantry').length;
  const first = forces
    .filter((f) => f.province === force.province && !ctx.gone.has(f.id))
    .sort((a, b) => infantry(b) - infantry(a) || (a.id < b.id ? -1 : 1))[0];
  return first?.id === force.id;
}

function mergeArmies(ctx: BotContext, forces: Force[]): void {
  const byProvince = new Map<ProvinceId, Force[]>();
  for (const force of forces) {
    if (!idle(ctx, force)) continue;
    // En una capital con guarnición no se une nada: lo que se separó de ella es para salir.
    if (ctx.params.garrisonUnits > 0 && ctx.nation.capitals.includes(force.province)) continue;
    byProvince.set(force.province, [...(byProvince.get(force.province) ?? []), force]);
  }
  for (const group of byProvince.values()) {
    if (group.length < 2) continue;
    const [host, ...others] = [...group].sort(
      (a, b) => b.power - a.power || (a.id < b.id ? -1 : 1),
    );
    if (!host) continue;
    for (const other of others) {
      ctx.orders.push({ type: 'mergeArmies', armyId: host.id, otherArmyId: other.id });
      ctx.gone.add(other.id);
      host.power += other.power;
      host.units += other.units;
    }
  }
}

/**
 * Guarnición de las capitales: si el ejército de una capital es mucho mayor que la guarnición,
 * separa lo que sobra en un ejército nuevo (que podrá salir en la próxima decisión).
 */
function splitGarrisons(ctx: BotContext, situation: Situation, forces: Force[]): void {
  for (const force of forces) {
    if (!idle(ctx, force) || !isGarrison(ctx, force, forces)) continue;
    const garrison = ctx.params.garrisonUnits + (situation.threat.has(force.province) ? 3 : 0);
    const units = unitsOf(force.army) ?? [];
    if (units.length < garrison + ctx.params.minArmyUnits) continue;
    // La infantería se queda de guarnición: sale primero lo demás.
    const indexes = units
      .map((unit, index) => ({ unit, index }))
      .sort((a, b) => Number(a.unit.type === 'infantry') - Number(b.unit.type === 'infantry'))
      .slice(0, units.length - garrison)
      .map(({ index }) => index)
      .sort((a, b) => a - b);
    ctx.orders.push({ type: 'splitArmy', armyId: force.id, unitIndexes: indexes });
    // El ejército que queda es la guarnición: no sale en esta decisión.
    ctx.busy.add(force.id);
  }
}

// ---------------------------------------------------------------- defensa

/** Manda refuerzos a las provincias propias amenazadas, empezando por las capitales. */
function defend(ctx: BotContext, situation: Situation, forces: Force[]): void {
  const threatened = [...situation.threat.entries()].sort(
    ([a, ta], [b, tb]) =>
      Number(ctx.nation.capitals.includes(b)) - Number(ctx.nation.capitals.includes(a)) ||
      tb - ta ||
      (a < b ? -1 : 1),
  );
  for (const [provinceId, threat] of threatened) {
    let power = situation.friendlyPower.get(provinceId) ?? 0;
    const province = provinceOf(ctx.view, provinceId);
    const needed = (threat * ctx.params.defenseRatio) / defenseMultiplier(province);
    const helpers = forces
      .filter(
        (f) =>
          idle(ctx, f) &&
          (f.reach.get(provinceId) ?? Infinity) <= ctx.params.operationRangeKm &&
          !situation.threat.has(f.province),
      )
      .sort((a, b) => (a.reach.get(provinceId) ?? 0) - (b.reach.get(provinceId) ?? 0));
    for (const helper of helpers) {
      if (power >= needed) break;
      if (move(ctx, helper, provinceId)) power += helper.power;
    }
  }
}

// ---------------------------------------------------------------- ataque

/** Defensa estimada de una provincia enemiga o sin dueño; null si no se sabe (no se ve). */
function estimatedDefense(
  view: GameView,
  situation: Situation,
  province: ProvinceView,
): number | null {
  if (province.visibility === 'unknown') return null;
  const power = situation.enemyPower.get(province.id) ?? 0;
  return power * (province.owner === null ? 1 : defenseMultiplier(province));
}

/** Se ve con detalle (reconocimiento vigente) o se está reconociendo ya. */
function reconnoitred(ctx: BotContext, provinceId: ProvinceId): boolean {
  const active = ctx.nation.intelReports.some(
    (r) =>
      r.kind === 'reconnaissance' &&
      r.provinceId === provinceId &&
      r.expiresAt !== null &&
      r.expiresAt > ctx.view.tick,
  );
  const pending = ctx.nation.queues.intel.some(
    (a) => a.type === 'reconnaissance' && a.data.province === provinceId,
  );
  return active || pending;
}

/** Distancia por la red de provincias hasta territorio propio o aliado (como el servidor). */
function distanceToFriendly(view: GameView, provinceId: ProvinceId, maxKm: number): number {
  const dist = new Map<ProvinceId, number>([[provinceId, 0]]);
  const open = [provinceId];
  while (open.length > 0) {
    open.sort((a, b) => (dist.get(a) ?? 0) - (dist.get(b) ?? 0));
    const current = open.shift();
    if (current === undefined) break;
    const here = dist.get(current) ?? 0;
    const province = provinceOf(view, current);
    if (friendlyProvince(view, province)) return here;
    for (const n of province.neighbors) {
      const candidate = here + n.distanceKm;
      if (candidate > maxKm || candidate >= (dist.get(n.id) ?? Infinity)) continue;
      if (!dist.has(n.id)) open.push(n.id);
      dist.set(n.id, candidate);
    }
  }
  return Infinity;
}

/** Inteligencia: reconocimiento de un objetivo antes de atacarlo. Devuelve si lo ha pedido. */
export function requestReconnaissance(ctx: BotContext, provinceId: ProvinceId): boolean {
  const province = provinceOf(ctx.view, provinceId);
  if (friendlyProvince(ctx.view, province) || reconnoitred(ctx, provinceId)) return false;
  if ((ctx.queued.get('intel') ?? []).length > 0 || !queueHasRoom(ctx, 'intel', 2)) return false;
  const range = INTEL.reconnaissance.rangeKm;
  if (distanceToFriendly(ctx.view, provinceId, range) > range) return false;
  const cost = INTEL.reconnaissance.cost;
  if (!affordable(ctx, 'intel', cost)) return false;
  queueOrder(
    ctx,
    'intel',
    { type: 'queueAction', actionType: 'reconnaissance', data: { province: provinceId } },
    cost,
  );
  return true;
}

/** La provincia está al alcance de la red de suministro (o es vecina de ella). */
function suppliable(ctx: BotContext, province: ProvinceView): boolean {
  const max = ctx.params.maxSupplyCost;
  const node = ctx.view.supply.provinces[province.id];
  if (node) return node.cost <= max;
  return province.neighbors.some((n) => {
    const neighbor = ctx.view.supply.provinces[n.id];
    return neighbor !== undefined && neighbor.cost <= max - 1;
  });
}

function targetValue(ctx: BotContext, province: ProvinceView): number {
  const capital = Object.values(ctx.view.nations).some((n) => n.capitals.includes(province.id));
  return 1 + province.population / 20 + (capital ? 4 : 0) + (province.owner === null ? 1 : 0);
}

/** Ataca provincias enemigas (o sin dueño) vecinas más débiles, con reconocimiento previo. */
function attack(ctx: BotContext, situation: Situation, forces: Force[]): void {
  const targets = Object.values(ctx.view.provinces).filter(
    (p) =>
      !friendlyProvince(ctx.view, p) &&
      hostileProvince(ctx.view, p) &&
      canEnterIn(ctx.view, p) &&
      p.neighbors.some((n) => {
        const neighbor = provinceOf(ctx.view, n.id);
        return neighbor.owner === ctx.me || forces.some((f) => f.province === n.id);
      }) &&
      suppliable(ctx, p),
  );
  const scored = targets
    .map((province) => {
      const defense = estimatedDefense(ctx.view, situation, province);
      return { province, defense, score: targetValue(ctx, province) / ((defense ?? 50) + 20) };
    })
    .sort((a, b) => b.score - a.score || (a.province.id < b.province.id ? -1 : 1));

  let launched = 0;
  for (const { province, defense } of scored) {
    if (launched >= ctx.params.attacksPerThink) return;
    const unseenArmies = enemiesAt(situation, province.id).some((a) => a.detail === null);
    const needsRecon = defense === null || (unseenArmies && !reconnoitred(ctx, province.id));
    if (needsRecon && ctx.random() < ctx.params.reconChance) {
      requestReconnaissance(ctx, province.id);
      continue;
    }
    if (defense === null) continue;
    const needed = Math.max(defense * ctx.params.attackRatio, 1);
    const available = forces
      .filter(
        (f) =>
          idle(ctx, f) &&
          canLeave(ctx, situation, f, province.id) &&
          (f.reach.get(province.id) ?? Infinity) <= ctx.params.operationRangeKm,
      )
      .sort((a, b) => (a.reach.get(province.id) ?? 0) - (b.reach.get(province.id) ?? 0));
    const group: Force[] = [];
    let power = 0;
    for (const force of available) {
      if (power >= needed) break;
      group.push(force);
      power += force.power;
    }
    if (power < needed) continue;
    for (const force of group) move(ctx, force, province.id);
    launched++;
  }
}

// ---------------------------------------------------------------- logística y concentración

/** Los ejércitos quietos con poco suministro y fuera de la red vuelven a ella. */
function keepSupplied(ctx: BotContext, forces: Force[]): void {
  for (const force of forces) {
    if (!idle(ctx, force) || fullOf(force.army).supply >= ctx.params.lowSupply) continue;
    if (ctx.view.supply.provinces[force.province]) continue;
    const home = [...force.reach.entries()]
      .filter(([id]) => ctx.view.supply.provinces[id] && provinceOf(ctx.view, id).owner === ctx.me)
      .sort(([a, da], [b, db]) => da - db || (a < b ? -1 : 1))[0];
    if (home) move(ctx, force, home[0]);
  }
}

/**
 * Los ejércitos quietos lejos del frente (o pequeños) van al punto de reunión: la provincia del
 * frente con más poder propio. Allí se unen en la próxima decisión.
 */
function gather(ctx: BotContext, situation: Situation, forces: Force[]): void {
  const rally = [...situation.front]
    .map((id) => ({ id, power: situation.friendlyPower.get(id) ?? 0 }))
    .sort((a, b) => b.power - a.power || (a.id < b.id ? -1 : 1))[0]?.id;
  if (!rally) return;
  for (const force of forces) {
    if (!idle(ctx, force) || !canLeave(ctx, situation, force)) continue;
    const atFront = situation.front.has(force.province);
    if (atFront && force.units >= ctx.params.minArmyUnits) continue;
    if (isGarrison(ctx, force, forces)) continue;
    move(ctx, force, rally);
  }
}

// ---------------------------------------------------------------- formación y postura

/** Contra la postura enemiga conocida: asalto > flanqueo > defensa > asalto. */
const COUNTER: Record<Posture, Posture> = {
  assault: 'defend',
  flank: 'assault',
  defend: 'flank',
  hold: 'hold',
};

interface EnemyProfile {
  artillery: boolean;
  formation: Formation | null;
  posture: Posture | null;
}

function profile(enemies: ArmyView[]): EnemyProfile {
  let artillery = 0;
  let total = 0;
  let formation: Formation | null = null;
  let posture: Posture | null = null;
  for (const army of enemies) {
    const units = unitsOf(army);
    if (units) {
      total += units.length;
      artillery += units.filter((u) => u.type === 'artillery').length;
    } else {
      total += 1;
      if (army.mainType === 'artillery') artillery += 1;
    }
    formation ??= army.detail?.formation ?? null;
    posture ??= army.detail?.posture ?? null;
  }
  return { artillery: total > 0 && artillery / total >= 0.3, formation, posture };
}

function mostlyArmored(army: ArmyView): boolean {
  const units = unitsOf(army) ?? [];
  const armored = units.filter((u) => u.type === 'armor' || u.type === 'mediumArmor').length;
  return armored * 2 > units.length;
}

function attackStance(ctx: BotContext, enemy: EnemyProfile): [Formation, Posture] {
  const formation: Formation = enemy.artillery
    ? 'dispersed'
    : enemy.formation === 'line'
      ? 'wedge'
      : 'line';
  const posture =
    enemy.formation === 'entrenched'
      ? 'flank'
      : enemy.posture
        ? COUNTER[enemy.posture]
        : ctx.params.attackPosture;
  return [formation, posture];
}

function defenseStance(
  army: ArmyView,
  province: ProvinceView,
  enemy: EnemyProfile,
): [Formation, Posture] {
  const posture = enemy.posture ? COUNTER[enemy.posture] : 'defend';
  // Los blindados en llanura rinden más en línea; contra artillería, dispersos.
  if (enemy.artillery) return ['dispersed', posture];
  if (province.terrain === 'plains' && mostlyArmored(army)) return ['line', 'hold'];
  return ['entrenched', posture];
}

/** Formación y postura según la situación, el terreno y lo que se sabe del enemigo. */
function chooseStances(ctx: BotContext, situation: Situation, forces: Force[]): void {
  for (const force of forces) {
    if (ctx.gone.has(force.id)) continue;
    const full = fullOf(force.army);
    if (
      full.retreat !== null ||
      ctx.orders.some((o) => o.type === 'retreat' && o.armyId === force.id)
    ) {
      continue;
    }
    const destination = ctx.moves.get(force.id) ?? full.path.at(-1) ?? null;
    const here = provinceOf(ctx.view, force.province);
    let stance: [Formation, Posture];
    if (here.combat?.nations.includes(ctx.me)) {
      const enemy = profile(enemiesAt(situation, here.id));
      stance = friendlyProvince(ctx.view, here)
        ? defenseStance(force.army, here, enemy)
        : attackStance(ctx, enemy);
    } else if (destination !== null) {
      const target = provinceOf(ctx.view, destination);
      const nextStep = ctx.moves.has(force.id) ? destination : (full.path[0] ?? destination);
      const nearEnemy =
        hostileProvince(ctx.view, provinceOf(ctx.view, nextStep)) ||
        enemiesAt(situation, nextStep).length > 0;
      stance = nearEnemy
        ? attackStance(ctx, profile(enemiesAt(situation, target.id)))
        : ['column', full.posture];
    } else {
      const enemy = profile(
        situation.enemies.filter(
          (e) => here.neighbors.some((n) => n.id === e.province) || e.province === here.id,
        ),
      );
      stance = defenseStance(force.army, here, enemy);
    }
    const [formation, posture] = stance;
    if (formation !== full.formation) {
      ctx.orders.push({ type: 'setFormation', armyId: force.id, formation });
    }
    if (posture !== full.posture)
      ctx.orders.push({ type: 'setPosture', armyId: force.id, posture });
  }
}

/**
 * Militar: retirarse si pierde, agrupar, defender lo amenazado, atacar al vecino débil, no
 * alejarse del suministro, concentrar fuerzas y elegir formación y postura.
 */
export function military(ctx: BotContext, situation: Situation): void {
  if (ctx.relationsChanged) return;
  const forces = forcesOf(ctx, situation);
  retreatLosing(ctx, situation, forces);
  mergeArmies(ctx, forces);
  splitGarrisons(ctx, situation, forces);
  defend(ctx, situation, forces);
  attack(ctx, situation, forces);
  keepSupplied(ctx, forces);
  gather(ctx, situation, forces);
  chooseStances(ctx, situation, forces);
}
