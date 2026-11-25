import { RULES } from '../data/rules';
import { SOCIETY } from '../data/society';
import { SUPPLY } from '../data/supply';
import { atWar, belligerents } from '../relations';
import type { Army, GameEvent, GameState, NationId } from '../types';
import { armiesByProvince, totalStrength } from '../world';

/**
 * Nación que ocupa la provincia: la de más fuerza total entre los ejércitos presentes (empate:
 * menor id). Null si no hay ejércitos o si hay naciones en guerra entre sí.
 */
function occupier(state: GameState, armies: Army[]): NationId | null {
  const strength = new Map<NationId, number>();
  for (const army of armies) {
    strength.set(army.owner, (strength.get(army.owner) ?? 0) + totalStrength(army));
  }
  const nations = [...strength.keys()].sort();
  if (nations.length === 0 || belligerents(state, nations).length > 0) return null;
  return nations.reduce((best, nationId) =>
    (strength.get(nationId) ?? 0) > (strength.get(best) ?? 0) ? nationId : best,
  );
}

/**
 * 6. Una provincia ocupada sin combate pasa al ocupante tras RULES.captureTicks ticks seguidos,
 * si no tiene dueño o su dueño está en guerra con el ocupante. Nunca se conquista la provincia
 * de un aliado ni la de una nación en paz. Si hay ejércitos de varias naciones aliadas, el
 * ocupante es la de más fuerza total. Los ejércitos en retirada ni ocupan ni impiden ocupar.
 * La provincia conquistada pierde SUPPLY.conquestInfrastructureLoss niveles de infraestructura.
 */
export function resolveConquest(state: GameState, events: GameEvent[]): void {
  const byProvince = armiesByProvince(state);
  for (const province of Object.values(state.provinces)) {
    const armies = (byProvince[province.id] ?? []).filter((army) => army.retreat === null);
    const candidate = province.combat === null ? occupier(state, armies) : null;
    const canCapture =
      candidate !== null && (province.owner === null || atWar(state, province.owner, candidate));

    if (!canCapture) {
      province.capture = null;
      continue;
    }
    if (province.capture?.by !== candidate) province.capture = { by: candidate, ticks: 0 };
    province.capture.ticks++;
    if (province.capture.ticks < RULES.captureTicks) continue;

    events.push({
      type: 'provinceConquered',
      tick: state.tick,
      provinceId: province.id,
      from: province.owner,
      to: candidate,
    });
    province.owner = candidate;
    province.capture = null;
    // La población de una provincia recién conquistada no está con su nuevo dueño.
    province.stability = SOCIETY.conqueredStability;
    province.support = SOCIETY.conqueredSupport;
    // Destrucción en el combate y en la retirada.
    province.infrastructure = Math.max(
      0,
      province.infrastructure - SUPPLY.conquestInfrastructureLoss,
    );
  }
}
