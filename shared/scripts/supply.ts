/**
 * Logística del escenario de prueba en un tick: para cada ejército, su fuente, ruta, coste,
 * cuello de botella y suministro resultante; y el estado de los depósitos.
 * Uso: npx tsx shared/scripts/supply.ts [tick]   (por defecto, tick 0)
 */
import { computeSupply, createGame, simulate, TEST_SCENARIO, type GameState } from '../src/index';

const tick = Number(process.argv[2] ?? 0);
if (!Number.isInteger(tick) || tick < 0) throw new Error('Uso: supply.ts [tick]');

const state: GameState = simulate(createGame(TEST_SCENARIO, 42), [], tick).state;
const supply = computeSupply(state);
const round = (value: number, digits = 2): string => value.toFixed(digits);

console.log(`== Tick ${state.tick}\n`);
const header = [
  'Ejército',
  'Unid.',
  'Fuente',
  'Ruta',
  'Coste',
  'Dist.',
  'Cuello (cap/carga)',
  'Cap.',
  'Dep.',
  'Objetivo',
  'Actual',
];
const rows = Object.values(state.armies).map((army) => {
  const s = supply.armies[army.id];
  if (!s) {
    return [
      army.id,
      String(army.units.length),
      '—',
      `(sin ruta) ${army.province}`,
      '—',
      '—',
      '—',
      '—',
      '—',
      '0',
      round(army.supply, 1),
    ];
  }
  const bottleneck = s.bottleneck
    ? `${s.bottleneck.key} ${round(s.bottleneck.capacity, 1)}/${s.bottleneck.load}`
    : '—';
  return [
    army.id,
    String(army.units.length),
    s.source,
    s.path.join(' → '),
    round(s.cost),
    round(s.distanceFactor),
    bottleneck,
    round(s.capacityFactor),
    round(s.depotFactor),
    round(s.target, 1),
    round(army.supply, 1),
  ];
});
const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
const line = (cells: string[]): string =>
  `| ${cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(' | ')} |`;
console.log(line(header));
console.log(line(widths.map((w) => '-'.repeat(w))));
for (const row of rows) console.log(line(row));

console.log('\nDepósitos:');
for (const province of Object.values(state.provinces)) {
  if (!province.depot) continue;
  const draw = supply.depotDraw[province.id] ?? 0;
  console.log(
    `  ${province.id} (${province.owner ?? 'sin dueño'}): reserva ${round(province.depot.reserve, 0)}, ` +
      `piden ${draw}/tick, ${province.depot.connected ? 'conectado' : 'aislado'}`,
  );
}
