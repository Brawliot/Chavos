import type { GameState } from './types';

/**
 * Orden canónico del estado. El motor recorre naciones, provincias, ejércitos, propuestas, colas...
 * con Object.values/keys/entries, y ese orden cambia el resultado (sumas en coma flotante, quién se
 * queda sin un recurso escaso, orden de los combates y de las tiradas del RNG, empates). Para que
 * el resultado dependa solo del contenido del estado, y no del orden de sus claves (que se pierde,
 * por ejemplo, al guardarlo en jsonb), cada punto de entrada que modifica el estado (createGame,
 * applyOrders y runTick) deja todos sus registros ordenados por id con `canonicalize`: así todos
 * los recorridos van en orden de id.
 */

/** Las claves están en orden de id. */
function isSorted(record: object): boolean {
  let previous: string | null = null;
  for (const key in record) {
    if (previous !== null && previous > key) return false;
    previous = key;
  }
  return true;
}

/** El mismo registro con las claves en orden de id (el mismo objeto si ya lo estaban). */
export function sortedRecord<T extends object>(record: T): T {
  if (isSorted(record)) return record;
  const sorted = {} as T;
  for (const key of Object.keys(record).sort()) {
    (sorted as Record<string, unknown>)[key] = (record as Record<string, unknown>)[key];
  }
  return sorted;
}

/** Valores de un registro en orden de id (sin modificarlo). */
export function valuesById<T>(record: Partial<Record<string, T>>): T[] {
  return Object.keys(record)
    .sort()
    .flatMap((key) => {
      const value = record[key];
      return value === undefined ? [] : [value];
    });
}

/** Ordena por id todos los registros del estado (sin cambiar su contenido). */
export function canonicalize(state: GameState): void {
  state.nations = sortedRecord(state.nations);
  state.provinces = sortedRecord(state.provinces);
  state.armies = sortedRecord(state.armies);
  const { diplomacy } = state;
  diplomacy.relations = sortedRecord(diplomacy.relations);
  diplomacy.armistices = sortedRecord(diplomacy.armistices);
  diplomacy.armisticeEnded = sortedRecord(diplomacy.armisticeEnded);
  diplomacy.proposals = sortedRecord(diplomacy.proposals);
  for (const nation of Object.values(state.nations)) {
    nation.queues.provinces = sortedRecord(nation.queues.provinces);
    nation.intel.provinces = sortedRecord(nation.intel.provinces);
    nation.intel.armies = sortedRecord(nation.intel.armies);
  }
  for (const province of Object.values(state.provinces)) {
    province.buildings = sortedRecord(province.buildings);
    if (province.combat) province.combat.fortune = sortedRecord(province.combat.fortune);
  }
}
