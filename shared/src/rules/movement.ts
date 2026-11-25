import { FORMATIONS, RULES, TERRAIN } from '../data/rules';
import type { Army, GameEvent, GameState, Terrain } from '../types';
import { techsOf, unitStats } from '../techs';
import { hasEnemies } from '../relations';
import { armiesByProvince, getProvince } from '../world';

/** Km por tick: unidad más lenta × formación × terreno de la provincia a la que entra. */
export function armySpeed(state: GameState, army: Army, terrain: Terrain): number {
  const techs = techsOf(state, army.owner);
  const slowest = Math.min(...army.units.map((unit) => unitStats(techs, unit.type).speedKmPerTick));
  return slowest * FORMATIONS[army.formation].speed * TERRAIN[terrain].speed;
}

/**
 * 3. Avanza los ejércitos por su ruta. Un ejército con enemigos combatiendo en su provincia
 * queda trabado y no se mueve, salvo que esté en retirada. Al llegar a una provincia el
 * progreso vuelve a 0 (los km sobrantes del tick se pierden).
 * También actualiza el atrincheramiento (ver updateEntrenchment).
 */
export function moveArmies(state: GameState, events: GameEvent[]): void {
  const byProvince = armiesByProvince(state);
  for (const army of Object.values(state.armies)) {
    if (army.retreat) army.retreat.ticks++;
    updateEntrenchment(state, army);
    if (army.path.length > 0) advance(state, army, byProvince[army.province] ?? [], events);
  }
}

/**
 * Quieto en formación atrincherada: sube fuera de combate y se mantiene en combate.
 * Moviéndose o en otra formación: vuelve a 0.
 */
function updateEntrenchment(state: GameState, army: Army): void {
  if (army.path.length > 0 || army.formation !== 'entrenched') {
    army.entrenchment = 0;
  } else if (getProvince(state, army.province).combat === null) {
    army.entrenchment = Math.min(1, army.entrenchment + 1 / RULES.entrenchTicks);
  }
}

function advance(state: GameState, army: Army, here: Army[], events: GameEvent[]): void {
  const next = army.path[0];
  if (next === undefined) return;
  if (army.retreat === null && hasEnemies(state, here, army.owner)) return;

  const leg = getProvince(state, army.province).neighbors.find((n) => n.id === next);
  if (!leg) throw new Error(`Ruta inválida: ${army.province} -> ${next}`);
  army.progressKm += armySpeed(state, army, getProvince(state, next).terrain);
  if (army.progressKm < leg.distanceKm) return;

  army.province = next;
  army.path.shift();
  army.progressKm = 0;
  if (army.path.length > 0) return;
  army.retreat = null;
  events.push({
    type: 'armyArrived',
    tick: state.tick,
    armyId: army.id,
    nationId: army.owner,
    provinceId: army.province,
  });
}
