import { RULES } from '../data/rules';
import { SUPPLY } from '../data/supply';
import { computeSupply, depotData, depotFor, type SupplyResult } from '../supply';
import { techsOf, unitStats } from '../techs';
import type { GameEvent, GameState } from '../types';
import { reduceSupply, removeDeadUnits } from '../world';

/**
 * 3. Suministro: cada ejército tiende al nivel que la red le puede entregar (supply.ts), y los
 * depósitos gastan y rellenan su reserva.
 */
export function updateSupply(state: GameState, events: GameEvent[]): void {
  const supply = computeSupply(state);
  supplyArmies(state, supply, events);
  updateDepots(state, supply, events);
}

/**
 * El suministro recorre cada tick SUPPLY.approachRate de la distancia a su nivel objetivo (a menos
 * de 1, lo alcanza). Los efectos no cambian: con ruta hasta una fuente (objetivo > 0) recupera
 * moral fuera de combate; sin ella pierde moral, y con suministro 0, fuerza (desgaste).
 */
function supplyArmies(state: GameState, supply: SupplyResult, events: GameEvent[]): void {
  for (const army of Object.values(state.armies)) {
    const target = supply.armies[army.id]?.target ?? 0;
    const gap = target - army.supply;
    const next = Math.abs(gap) < 1 ? target : army.supply + gap * SUPPLY.approachRate;
    if (next < army.supply) reduceSupply(state, army, army.supply - next, events);
    else army.supply = next;

    if (target > 0) {
      if (state.provinces[army.province]?.combat === null) {
        army.morale = Math.min(100, army.morale + RULES.moraleRecoveryPerTick);
      }
      continue;
    }
    army.morale = Math.max(0, army.morale - RULES.unsuppliedMoraleLossPerTick);
    if (army.supply > 0) continue;
    for (const unit of army.units)
      unit.strength -= unitStats(techsOf(state, army.owner), unit.type).hp * RULES.attritionPerTick;
    removeDeadUnits(state, army, events);
  }
}

/**
 * Depósitos: los ejércitos que se abastecen de uno gastan su reserva; se rellena solo si está
 * conectado con una capital del grupo de su dueño. Eventos al quedar aislado y al vaciarse
 * estando aislado. Un depósito nuevo empieza vacío; si baja de nivel, su reserva se ajusta al
 * nuevo máximo.
 */
function updateDepots(state: GameState, supply: SupplyResult, events: GameEvent[]): void {
  for (const province of Object.values(state.provinces)) {
    const data = depotData(province.buildings);
    if (!data) {
      province.depot = null;
      continue;
    }
    province.depot ??= depotFor(province.buildings, 'empty');
    const depot = province.depot;
    if (!depot) continue;
    const owner = province.owner;
    const group = owner === null ? undefined : supply.groupOf.get(owner);
    const network = group === undefined ? undefined : supply.networks.get(group);
    const connected = network?.linkedToCapital.has(province.id) ?? false;
    const refill = connected ? (data.reserveRefillPerTick ?? 0) : 0;
    const before = depot.reserve;
    const max = data.supplyReserve ?? 0;
    depot.reserve = Math.min(
      max,
      Math.max(0, before - (supply.depotDraw[province.id] ?? 0) + refill),
    );
    // Conectado, un depósito agotado se rellena en cada tick: solo se avisa si está aislado.
    if (owner !== null && !connected && before > 0 && depot.reserve === 0) {
      events.push({
        type: 'depotEmpty',
        tick: state.tick,
        nationId: owner,
        provinceId: province.id,
      });
    }
    if (owner !== null && depot.connected && !connected) {
      events.push({
        type: 'depotIsolated',
        tick: state.tick,
        nationId: owner,
        provinceId: province.id,
      });
    }
    depot.connected = connected;
  }
}
