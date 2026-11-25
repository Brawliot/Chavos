/**
 * Rendimiento del motor: cuánto tarda simulate en avanzar 1000 ticks y qué pasos del tick pesan
 * más, con el escenario de prueba y con uno sintético grande (300 provincias, 10 naciones, 100
 * ejércitos). Repetirlo después de cada sistema.
 * Uso: npx tsx shared/scripts/perf.ts
 */
import { performance } from 'node:perf_hooks';
import {
  createGame,
  simulate,
  TEST_SCENARIO,
  type GameEvent,
  type GameState,
  type NationOrder,
  type Scenario,
  type Terrain,
  type UnitType,
} from '../src/index';
import { TICK_STEPS } from '../src/simulate';

const TICKS = 1000;

/**
 * Rejilla de 20 × 15 provincias. Cada nación tiene 2 columnas (30 provincias) con la capital en
 * el centro; aliados a la izquierda, eje a la derecha. Cada nación tiene 10 ejércitos.
 */
function largeScenario(): Scenario {
  const cols = 20;
  const rows = 15;
  const id = (c: number, r: number) => `p${c}-${r}`;
  const terrains: Terrain[] = ['plains', 'forest', 'plains', 'mountain', 'city', 'coast'];
  const nations = Array.from({ length: 10 }, (_, n) => ({
    id: `n${n}`,
    name: `Nación ${n}`,
    side: n < 5 ? ('allies' as const) : ('axis' as const),
    capitals: [id(n * 2, 7)],
    resources: { money: 5000, food: 5000, oil: 3000, steel: 3000, manpower: 3000 },
    techs: [],
    expectations: { military: 70, territorial: 70, economic: 70, geopolitical: 50 },
  }));
  const provinces: Scenario['provinces'] = [];
  const connections: Scenario['connections'] = [];
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const capital = r === 7 && c % 2 === 0;
      provinces.push({
        id: id(c, r),
        name: id(c, r),
        owner: `n${Math.floor(c / 2)}`,
        terrain: capital ? 'city' : (terrains[(c * 7 + r * 3) % terrains.length] ?? 'plains'),
        population: capital ? 50 : 20,
        // Un depósito por nación (fila 2) y puertos en la fila 0 de las columnas pares.
        buildings: capital
          ? { barracks: 1, factory: 1 }
          : r === 2 && c % 2 === 0
            ? { depot: 1 }
            : r === 0 && c % 2 === 0
              ? { port: 1 }
              : {},
        infrastructure: capital ? 3 : 1 + ((c + r) % 3),
        center: [c * 100 + 50, r * 100 + 50],
        polygon: [
          [c * 100, r * 100],
          [c * 100 + 100, r * 100],
          [c * 100 + 100, r * 100 + 100],
          [c * 100, r * 100 + 100],
        ],
      });
      if (c + 1 < cols) connections.push([id(c, r), id(c + 1, r), 100]);
      if (r + 1 < rows) connections.push([id(c, r), id(c, r + 1), 100]);
    }
  }
  const units: UnitType[] = ['infantry', 'infantry', 'infantry', 'armor', 'artillery'];
  const armies: Scenario['armies'] = [];
  for (let n = 0; n < 10; n++) {
    for (let a = 0; a < 10; a++) {
      armies.push({
        id: `n${n}-a${a}`,
        owner: `n${n}`,
        province: id(n * 2 + (a % 2), (a * 3) % rows),
        units,
      });
    }
  }
  const seaRoutes: Scenario['seaRoutes'] = [];
  for (let c = 0; c + 2 < cols; c += 2) seaRoutes.push([id(c, 0), id(c + 2, 0), 200]);
  return { nations, provinces, connections, seaRoutes, armies, actions: [] };
}

/** Todos los ejércitos marchan hacia el frente del bando contrario (columnas 9-10). */
function frontOrders(state: GameState): NationOrder[] {
  return Object.values(state.armies).map((army) => {
    const n = Number(army.owner.slice(1));
    const row = Number(army.province.split('-')[1]);
    return {
      nationId: army.owner,
      order: { type: 'move', armyId: army.id, to: `p${n < 5 ? 11 : 8}-${row}` },
    };
  });
}

/** Avanza tick a tick midiendo cada paso. Devuelve los ms por paso y el total. */
function profile(start: GameState, orders: NationOrder[]) {
  const totals = new Map<string, number>();
  let { state } = simulate(start, orders, 0);
  state = structuredClone(state);
  const events: GameEvent[] = [];
  const begin = performance.now();
  for (let i = 0; i < TICKS && state.result === null; i++) {
    state.tick++;
    for (const step of TICK_STEPS) {
      const t = performance.now();
      step.run(state, events);
      totals.set(step.name, (totals.get(step.name) ?? 0) + performance.now() - t);
    }
  }
  return { total: performance.now() - begin, totals, events, ticks: state.tick };
}

function report(name: string, start: GameState, orders: NationOrder[]): void {
  // Calentamiento y medición de simulate tal cual (incluye la copia inicial del estado).
  simulate(start, orders, 100);
  const t = performance.now();
  simulate(start, orders, TICKS);
  const wall = performance.now() - t;

  const { total, totals, events, ticks } = profile(start, orders);
  const combats = events.filter((e) => e.type === 'combatStarted').length;
  console.log(`\n== ${name}`);
  console.log(
    `${Object.keys(start.provinces).length} provincias, ${Object.keys(start.nations).length} naciones, ${Object.keys(start.armies).length} ejércitos; ${ticks} ticks, ${combats} combates`,
  );
  console.log(
    `simulate(${TICKS} ticks): ${wall.toFixed(0)} ms (${((wall / TICKS) * 1000).toFixed(0)} µs/tick)`,
  );
  console.log('Pasos más caros:');
  for (const [step, ms] of [...totals].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    console.log(
      `  ${step.padEnd(18)} ${ms.toFixed(1).padStart(8)} ms  ${((100 * ms) / total).toFixed(0).padStart(3)} %`,
    );
  }
}

const small = createGame(TEST_SCENARIO, 42);
report('Escenario de prueba', small, [
  { nationId: 'azul', order: { type: 'move', armyId: 'azul-2', to: 'capital-roja' } },
  { nationId: 'rojo', order: { type: 'move', armyId: 'rojo-2', to: 'llanura-norte' } },
]);
const large = createGame(largeScenario(), 42);
report('Escenario sintético grande', large, frontOrders(large));
