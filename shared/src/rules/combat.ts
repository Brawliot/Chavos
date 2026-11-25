import {
  FORMATIONS,
  POSTURES,
  RULES,
  SPECIAL_EFFECTS,
  TERRAIN,
  type SpecialEffect,
} from '../data/rules';
import type { UnitTypeDef } from '../data/units';
import { techsOf, unitStats } from '../techs';
import { nextRandom } from '../rng';
import { nearestRetreatProvince, startRetreat } from '../retreat';
import type {
  Army,
  BuildingType,
  GameEvent,
  GameState,
  NationId,
  Province,
  Terrain,
  Unit,
} from '../types';
import { atWar, belligerents, isAllied } from '../relations';
import { armiesByProvince, removeDeadUnits, totalStrength } from '../world';
import { armySpeed } from './movement';

/**
 * Marca "en combate" las provincias donde hay ejércitos (que no se retiran) de naciones en
 * guerra entre sí, y sortea la fortuna de cada nación participante. Si un combate ya está en
 * marcha, sortea la de las naciones que se suman. Se llama al principio del tick (antes del
 * suministro) y tras el movimiento.
 */
export function markCombats(state: GameState, events: GameEvent[]): void {
  const byProvince = armiesByProvince(state);
  for (const province of Object.values(state.provinces)) {
    const combatants = (byProvince[province.id] ?? []).filter((army) => army.retreat === null);
    const participants = belligerents(state, nationsOf(combatants));
    if (participants.length === 0) continue;
    if (province.combat === null) {
      province.combat = { fortune: {} };
      events.push({
        type: 'combatStarted',
        tick: state.tick,
        provinceId: province.id,
        nationIds: participants,
      });
    }
    for (const nationId of participants) {
      province.combat.fortune[nationId] ??= drawFortune(state);
    }
  }
}

/**
 * 5. Combaten los ejércitos que no están en retirada contra los de naciones en guerra con la
 * suya. Los que se retiran no hacen daño, pero durante RULES.pursuitTicks siguen recibiéndolo de
 * esas naciones. El combate termina cuando ya no quedan combatiendo dos naciones en guerra;
 * ganan las participantes que siguen allí.
 */
export function resolveCombat(state: GameState, events: GameEvent[]): void {
  markCombats(state, events);
  const byProvince = armiesByProvince(state);
  for (const province of Object.values(state.provinces)) {
    const armies = byProvince[province.id] ?? [];
    fight(state, province, armies, events);
    if (province.combat === null) continue;
    checkMorale(state, armies, events);
    const combatants = armies.filter((a) => state.armies[a.id] && a.retreat === null);
    const present = nationsOf(combatants);
    if (belligerents(state, present).length > 0) continue;
    const participants = Object.keys(province.combat.fortune);
    const winners = present.filter((nationId) => participants.includes(nationId));
    recordCombatResult(state, participants, winners);
    province.combat = null;
    events.push({
      type: 'combatEnded',
      tick: state.tick,
      provinceId: province.id,
      winners,
    });
  }
}

/** Anota las bajas de la nación (para los indicadores y el cansancio de guerra). */
function recordLosses(state: GameState, nationId: NationId, hpLost: number): void {
  const stats = state.nations[nationId]?.warStats;
  if (!stats || hpLost <= 0) return;
  stats.hpLost += hpLost;
  stats.pendingHpLost += hpLost;
}

/** Anota combates ganados (las participantes que siguen) y perdidos (el resto). */
function recordCombatResult(state: GameState, participants: NationId[], winners: NationId[]): void {
  for (const nationId of participants) {
    const stats = state.nations[nationId]?.warStats;
    if (!stats) continue;
    if (winners.includes(nationId)) {
      stats.combatsWon++;
      stats.pendingVictories++;
    } else {
      stats.combatsLost++;
    }
  }
}

/** Fortuna de la batalla: factor uniforme en [RULES.battleFortune.min, max]. */
function drawFortune(state: GameState): number {
  const { min, max } = RULES.battleFortune;
  return min + (max - min) * nextRandom(state);
}

/** Naciones de los ejércitos, sin repetir y ordenadas por id. */
function nationsOf(armies: Army[]): NationId[] {
  return [...new Set(armies.map((army) => army.owner))].sort();
}

function isTarget(army: Army): boolean {
  return army.retreat === null || army.retreat.ticks <= RULES.pursuitTicks;
}

/** Modificador de formación; la atrincherada se aplica según el nivel de atrincheramiento. */
export function formationModifier(army: Army, key: 'attack' | 'damageTaken'): number {
  const formation = FORMATIONS[army.formation];
  const value = formation[key];
  return formation.needsEntrenchment ? 1 + (value - 1) * army.entrenchment : value;
}

/**
 * La nación de `army` o una aliada es dueña de la provincia del combate y esta tiene el
 * edificio: exactamente a `level` si se indica, o a cualquier nivel si no.
 */
function defendsBuilding(
  battle: { state: GameState; province: Province } | undefined,
  army: Army,
  building: BuildingType,
  level?: number,
): boolean {
  if (!battle) return false;
  const { state, province } = battle;
  const current = province.buildings[building] ?? 0;
  return (
    province.owner !== null &&
    isAllied(state, province.owner, army.owner) &&
    (level === undefined ? current > 0 : current === level)
  );
}

/**
 * A quién se aplican los efectos: el ejército `holder` (y, si se conoce, su unidad), el enemigo
 * implicado y el combate (estado y provincia, necesarios para las condiciones de edificios).
 */
export interface EffectContext {
  holder: Army;
  holderUnit?: Unit;
  enemy?: { army: Army; unit: Unit };
  battle?: { state: GameState; province: Province };
}

function unitTypeCount(army: Army): number {
  return new Set(army.units.map((unit) => unit.type)).size;
}

/** Producto de los efectos especiales para `stat` cuyas condiciones se cumplen. */
export function effectMultiplier(stat: SpecialEffect['stat'], context: EffectContext): number {
  const { holder, holderUnit, enemy, battle } = context;
  let multiplier = 1;
  for (const effect of SPECIAL_EFFECTS) {
    if (effect.stat !== stat) continue;
    const { formation, posture, unitType, defendingBuilding } = effect.holder;
    if (formation && formation !== holder.formation) continue;
    if (posture && posture !== holder.posture) continue;
    if (unitType && unitType !== holderUnit?.type) continue;
    const army = effect.holderArmy;
    if (army?.hasUnitType && !holder.units.some((unit) => unit.type === army.hasUnitType)) {
      continue;
    }
    if (army?.minUnitTypes && unitTypeCount(holder) < army.minUnitTypes) continue;
    if (
      defendingBuilding &&
      !defendsBuilding(battle, holder, defendingBuilding.building, defendingBuilding.level)
    ) {
      continue;
    }
    const when = effect.when;
    if (when?.enemyFormation && when.enemyFormation !== enemy?.army.formation) continue;
    if (when?.enemyPosture && when.enemyPosture !== enemy?.army.posture) continue;
    if (when?.enemyUnitType && when.enemyUnitType !== enemy?.unit.type) continue;
    if (
      when?.enemyDefendsBuilding &&
      !(enemy && defendsBuilding(battle, enemy.army, when.enemyDefendsBuilding))
    ) {
      continue;
    }
    multiplier *= effect.multiplier;
  }
  return multiplier;
}

/** Multiplicador del daño recibido por defender en terreno propio o aliado (1 si no). */
export function terrainDamageTaken(state: GameState, army: Army, province: Province): number {
  if (province.owner === null || !isAllied(state, province.owner, army.owner)) return 1;
  const bonus =
    (1 - TERRAIN[province.terrain].damageTaken) *
    effectMultiplier('terrainBonus', { holder: army });
  return Math.max(0, 1 - bonus);
}

/** Persecución: daño extra (o menor) según lo rápido que es el perseguidor frente al que huye. */
export function pursuitFactor(
  state: GameState,
  pursuer: Army,
  target: Army,
  terrain: Terrain,
): number {
  if (target.retreat === null) return 1;
  return Math.min(
    RULES.pursuitMaxFactor,
    armySpeed(state, pursuer, terrain) / armySpeed(state, target, terrain),
  );
}

function attackFactor(army: Army): number {
  return (
    formationModifier(army, 'attack') *
    POSTURES[army.posture].attack *
    (0.5 + army.morale / 200) *
    (0.5 + army.supply / 200)
  );
}

function damageTakenFactor(state: GameState, army: Army, province: Province): number {
  return (
    formationModifier(army, 'damageTaken') *
    POSTURES[army.posture].damageTaken *
    terrainDamageTaken(state, army, province)
  );
}

/** Todos disparan a la vez: primero se calcula el daño y después se aplica. */
function fight(state: GameState, province: Province, armies: Army[], events: GameEvent[]): void {
  const damage = new Map<Unit, number>();
  const battle = { state, province };
  // Stats efectivos por nación y tipo, calculados una vez por combate.
  const statsCache = new Map<string, UnitTypeDef>();
  const stats = (army: Army, unit: Unit): UnitTypeDef => {
    const key = army.owner + '/' + unit.type;
    let found = statsCache.get(key);
    if (!found) {
      found = unitStats(techsOf(state, army.owner), unit.type);
      statsCache.set(key, found);
    }
    return found;
  };

  for (const attacker of armies) {
    if (attacker.retreat !== null) continue;
    const targets = armies.filter((a) => atWar(state, a.owner, attacker.owner) && isTarget(a));
    const targetCount = targets.reduce((sum, a) => sum + a.units.length, 0);
    if (targetCount === 0) continue;
    const random = 1 - RULES.combatRandomness / 2 + RULES.combatRandomness * nextRandom(state);
    // Sin combate en curso (persecución tras terminar) no hay fortuna: factor 1.
    const fortune = province.combat?.fortune[attacker.owner] ?? 1;
    const factor = (attackFactor(attacker) * random * fortune) / targetCount;

    for (const target of targets) {
      const taken =
        damageTakenFactor(state, target, province) *
        pursuitFactor(state, attacker, target, province.terrain);
      for (const unit of attacker.units) {
        const def = stats(attacker, unit);
        const terrain = def.armorClass === 'armored' ? TERRAIN[province.terrain].armoredAttack : 1;
        const base = (unit.strength / def.hp) * factor * terrain * taken;
        for (const targetUnit of target.units) {
          const targetDef = stats(target, targetUnit);
          const dealt =
            (base *
              def.damage[targetDef.armorClass] *
              effectMultiplier('damageDealt', {
                holder: attacker,
                holderUnit: unit,
                enemy: { army: target, unit: targetUnit },
                battle,
              }) *
              effectMultiplier('damageTaken', {
                holder: target,
                holderUnit: targetUnit,
                enemy: { army: attacker, unit },
                battle,
              })) /
            (1 + targetDef.defense / 10);
          damage.set(targetUnit, (damage.get(targetUnit) ?? 0) + dealt);
        }
      }
    }
  }
  if (damage.size === 0) return;

  for (const army of armies) {
    if (!army.units.some((unit) => damage.has(unit))) continue;
    const before = totalStrength(army);
    for (const unit of army.units) {
      unit.strength = Math.max(0, unit.strength - (damage.get(unit) ?? 0));
    }
    const lost = before - totalStrength(army);
    recordLosses(state, army.owner, lost);
    const percentLost = (lost / before) * 100;
    army.morale = Math.max(
      0,
      army.morale -
        RULES.combatMoraleLossPerTick -
        percentLost * RULES.combatMoraleLossPerPercentLost,
    );
    removeDeadUnits(state, army, events);
  }
}

/** Moral baja: retirada a una provincia propia vecina sin enemigos, o rendición si no hay. */
function checkMorale(state: GameState, armies: Army[], events: GameEvent[]): void {
  for (const army of armies) {
    if (!state.armies[army.id] || army.retreat !== null) continue;
    if (army.morale >= RULES.retreatMorale) continue;

    const target = nearestRetreatProvince(state, army);
    if (target) {
      events.push({
        type: 'armyRetreating',
        tick: state.tick,
        armyId: army.id,
        nationId: army.owner,
        from: army.province,
        to: target,
      });
      startRetreat(army, [target]);
    } else {
      delete state.armies[army.id];
      events.push({
        type: 'armySurrendered',
        tick: state.tick,
        armyId: army.id,
        nationId: army.owner,
        provinceId: army.province,
      });
    }
  }
}
