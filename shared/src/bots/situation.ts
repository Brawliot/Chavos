import { BUILDINGS } from '../data/buildings';
import { TERRAIN } from '../data/rules';
import type { NationId, ProvinceId } from '../types';
import type { ArmyView, GameView, ProvinceView } from '../view';
import {
  alliedIn,
  aliveNations,
  armyPower,
  atWarIn,
  friendlyProvince,
  hostileProvince,
  provinceOf,
} from './context';

/** Ejércitos vistos hace más de esto (memoria de inteligencia) ya no cuentan. */
const STALE_TICKS = 24;

/** Lo que el bot deduce de su vista al empezar cada decisión. */
export interface Situation {
  own: ArmyView[];
  /** Ejércitos en guerra con la nación, vistos ahora o hace poco. */
  enemies: ArmyView[];
  ownProvinces: ProvinceView[];
  /** Poder propio y aliado por provincia. */
  friendlyPower: Map<ProvinceId, number>;
  /** Poder enemigo por provincia. */
  enemyPower: Map<ProvinceId, number>;
  /** Poder enemigo en cada provincia propia o en sus vecinas (a 150 km o menos). */
  threat: Map<ProvinceId, number>;
  /** Provincias propias vecinas de una provincia que se puede conquistar. */
  front: Set<ProvinceId>;
  /** Va perdiendo claramente (ver `isLosing`). */
  losing: boolean;
}

const THREAT_RANGE_KM = 150;

function add(map: Map<ProvinceId, number>, id: ProvinceId, value: number): void {
  map.set(id, (map.get(id) ?? 0) + value);
}

/** Multiplicador defensivo de una provincia para quien la defiende (terreno y fortificación). */
export function defenseMultiplier(province: ProvinceView): number {
  const level = province.buildings?.fortification ?? 0;
  const fort = BUILDINGS.fortification.levels[level - 1]?.defenderDamageTaken ?? 1;
  return 1 / (TERRAIN[province.terrain].damageTaken * fort);
}

/**
 * Coalición de `nationId`: ella y las naciones vivas unidas por una cadena de alianzas (como
 * coalitionOf del motor, con lo público de la vista).
 */
export function coalitionOf(view: GameView, nationId: NationId): NationId[] {
  const alive = aliveNations(view).map((n) => n.id);
  const group = [nationId];
  for (let i = 0; i < group.length; i++) {
    const current = group[i] as NationId;
    for (const other of alive) {
      if (!group.includes(other) && alliedIn(view, current, other)) group.push(other);
    }
  }
  return group;
}

/** Peso público de una nación: provincias y puntuación total. */
export function nationWeight(view: GameView, nationId: NationId): number {
  const provinces = Object.values(view.provinces).filter((p) => p.owner === nationId).length;
  const total = view.nations[nationId]?.publicScore.total ?? 0;
  return provinces * (0.5 + total / 100);
}

export function coalitionWeight(view: GameView, nations: NationId[]): number {
  return nations.reduce((sum, id) => sum + nationWeight(view, id), 0);
}

/**
 * Va perdiendo claramente: ha perdido todas sus capitales, le quedan pocas provincias o su coalición pesa
 * mucho menos que la de sus enemigos.
 */
function isLosing(view: GameView, losingRatio: number, losingProvinces: number): boolean {
  const me = view.nations[view.nationId];
  if (!me) return false;
  if (me.capitals.every((c) => view.provinces[c]?.owner !== me.id)) return true;
  const owned = Object.values(view.provinces).filter((p) => p.owner === me.id).length;
  const initial = me.baseline?.provinces ?? owned;
  if (owned < initial * losingProvinces) return true;
  const enemies = aliveNations(view).filter((n) => atWarIn(view, me.id, n.id));
  if (enemies.length === 0) return false;
  const enemySide = new Set(enemies.flatMap((n) => coalitionOf(view, n.id)));
  const ours = coalitionWeight(view, coalitionOf(view, me.id));
  return ours < coalitionWeight(view, [...enemySide]) * losingRatio;
}

export function analyze(
  view: GameView,
  params: { losingRatio: number; losingProvinces: number },
): Situation {
  const me = view.nationId;
  const own: ArmyView[] = [];
  const enemies: ArmyView[] = [];
  const friendlyPower = new Map<ProvinceId, number>();
  const enemyPower = new Map<ProvinceId, number>();
  for (const army of Object.values(view.armies)) {
    if (army.full) own.push(army);
    if (alliedIn(view, me, army.owner)) {
      if (army.visibility !== 'lastKnown') add(friendlyPower, army.province, armyPower(army));
      continue;
    }
    if (!atWarIn(view, me, army.owner)) continue;
    if (army.visibility === 'lastKnown' && view.tick - army.seenAt > STALE_TICKS) continue;
    // Lo recordado de una provincia que ahora se ve ya no está allí.
    const place = provinceOf(view, army.province);
    if (army.visibility === 'lastKnown' && place.visibility === 'visible') continue;
    enemies.push(army);
    add(enemyPower, army.province, armyPower(army));
  }
  own.sort((a, b) => (a.id < b.id ? -1 : 1));
  enemies.sort((a, b) => (a.id < b.id ? -1 : 1));

  const ownProvinces = Object.values(view.provinces).filter((p) => p.owner === me);
  const threat = new Map<ProvinceId, number>();
  const front = new Set<ProvinceId>();
  for (const province of ownProvinces) {
    let danger = enemyPower.get(province.id) ?? 0;
    for (const n of province.neighbors) {
      const neighbor = provinceOf(view, n.id);
      if (n.distanceKm <= THREAT_RANGE_KM) danger += enemyPower.get(n.id) ?? 0;
      if (!friendlyProvince(view, neighbor) && hostileProvince(view, neighbor)) {
        front.add(province.id);
      }
    }
    if (danger > 0) threat.set(province.id, danger);
  }
  return {
    own,
    enemies,
    ownProvinces,
    friendlyPower,
    enemyPower,
    threat,
    front,
    losing: isLosing(view, params.losingRatio, params.losingProvinces),
  };
}
