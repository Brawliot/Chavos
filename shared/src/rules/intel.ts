import { INTEL } from '../data/intel';
import { reconnoitredProvinces, sightArmy } from '../intel';
import { alliedSet } from '../relations';
import type { GameState, ProvinceId } from '../types';
import { visibleProvinces } from '../vision';

/**
 * 18. Memoria de inteligencia de cada nación viva: guarda lo que ve ahora (a simple vista o con un
 * reconocimiento vigente) de las provincias y ejércitos que no son suyos ni aliados, con el tick.
 * - Un ejército recordado cuya provincia se ve ahora y ya no está allí se olvida.
 * - Lo visto hace más de INTEL.memoryTicks se olvida.
 * - Los informes de más de INTEL.reportRetentionTicks se borran.
 * La visión se calcula una vez por conjunto de aliados (los miembros de una alianza ven lo mismo).
 */
export function updateIntelMemory(state: GameState): void {
  const visionByFriends = new Map<string, Set<ProvinceId>>();
  for (const nation of Object.values(state.nations)) {
    if (nation.eliminatedAt !== null) continue;
    const friends = alliedSet(state, nation.id);
    const key = [...friends].sort().join('|');
    let vision = visionByFriends.get(key);
    if (!vision) {
      vision = visibleProvinces(state, nation.id, friends);
      visionByFriends.set(key, vision);
    }
    const detailed = reconnoitredProvinces(state, nation.id);
    const seen = detailed.size > 0 ? new Set([...vision, ...detailed]) : vision;
    const memory = nation.intel;

    for (const id of seen) {
      const province = state.provinces[id];
      if (!province || (province.owner !== null && friends.has(province.owner))) {
        continue;
      }
      memory.provinces[id] = { tick: state.tick, buildings: { ...province.buildings } };
    }
    for (const army of Object.values(state.armies)) {
      if (friends.has(army.owner) || !seen.has(army.province)) continue;
      memory.armies[army.id] = sightArmy(state, army, detailed.has(army.province));
    }

    const oldest = state.tick - INTEL.memoryTicks;
    for (const [id, sighting] of Object.entries(memory.armies)) {
      if (!sighting) continue;
      const moved =
        sighting.tick < state.tick &&
        seen.has(sighting.province) &&
        state.armies[id]?.province !== sighting.province;
      if (moved || sighting.tick < oldest) delete memory.armies[id];
    }
    for (const [id, sighting] of Object.entries(memory.provinces)) {
      if (sighting && sighting.tick < oldest) delete memory.provinces[id];
    }
    nation.intelReports = nation.intelReports.filter(
      (report) => state.tick - report.tick <= INTEL.reportRetentionTicks,
    );
  }
}
