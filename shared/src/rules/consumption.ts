import { buildingLevel } from '../data/buildings';
import { RESOURCES, RULES } from '../data/rules';
import { buildingsOf, emptyResources, spend } from '../economy';
import { techsOf, unitStats } from '../techs';
import type { Army, GameEvent, GameState, Resources, TechId } from '../types';
import { getNation, reduceSupply } from '../world';

export function armyUpkeep(techs: readonly TechId[], army: Army): Resources {
  const total = emptyResources();
  for (const unit of army.units) {
    const upkeep = unitStats(techs, unit.type).upkeep;
    for (const resource of RESOURCES) total[resource] += upkeep[resource] ?? 0;
  }
  return total;
}

/**
 * 8. Los ejércitos pagan su mantenimiento; si no alcanza algún recurso, pierden suministro.
 * Los recursos no bajan de 0 (ver spend).
 */
export function consumeResources(state: GameState, events: GameEvent[]): void {
  for (const army of Object.values(state.armies)) {
    const nation = getNation(state, army.owner);
    const cost = armyUpkeep(techsOf(state, army.owner), army);
    let short = false;
    for (const resource of RESOURCES) {
      if (cost[resource] > 0 && spend(nation, resource, cost[resource]) < cost[resource]) {
        short = true;
      }
    }
    if (short) reduceSupply(state, army, RULES.shortageSupplyLossPerTick, events);
  }
}

/**
 * 9. Los edificios pagan su mantenimiento al dueño de la provincia. Si falta un recurso se paga
 * lo que haya; el efecto de la escasez es que el edificio deja de producir (rules/production.ts).
 */
export function payBuildingUpkeep(state: GameState): void {
  for (const province of Object.values(state.provinces)) {
    if (province.owner === null) continue;
    const nation = getNation(state, province.owner);
    for (const [building, level] of buildingsOf(province)) {
      const upkeep = buildingLevel(building, level)?.upkeep ?? {};
      for (const resource of RESOURCES) {
        const amount = upkeep[resource] ?? 0;
        if (amount > 0) spend(nation, resource, amount);
      }
    }
  }
}
