/**
 * Evolución de la matriz de indicadores y la puntuación de cada nación durante 30 días de juego
 * del escenario de prueba, con unas pocas órdenes al empezar.
 * Uso: npx tsx shared/scripts/scores.ts
 */
import {
  createGame,
  simulate,
  TEST_SCENARIO,
  type Aspect,
  type DailyRecord,
  type NationOrder,
} from '../src/index';

const DAYS = 30;
const ASPECTS: Aspect[] = ['military', 'territorial', 'economic', 'geopolitical'];

const orders: NationOrder[] = [
  // Azul ocupa la llanura sin dueño y ataca la capital roja; rojo contraataca por el norte.
  { nationId: 'azul', order: { type: 'move', armyId: 'azul-1', to: 'llanura-central' } },
  { nationId: 'azul', order: { type: 'move', armyId: 'azul-2', to: 'capital-roja' } },
  { nationId: 'rojo', order: { type: 'move', armyId: 'rojo-2', to: 'llanura-norte' } },
  // Verde ayuda a azul; negro declara la guerra a la neutral gris.
  {
    nationId: 'verde',
    order: { type: 'sendResources', target: 'azul', resources: { money: 150, food: 100 } },
  },
  { nationId: 'negro', order: { type: 'declareWar', target: 'gris' } },
];

const { state, events } = simulate(createGame(TEST_SCENARIO, 42), orders, DAYS * 24);

const rejected = events.filter((e) => e.type === 'orderRejected');
if (rejected.length > 0) console.log('Órdenes rechazadas:', rejected);
const notable = events.filter((e) =>
  [
    'provinceConquered',
    'combatEnded',
    'resourcesDelivered',
    'warDeclared',
    'nationEliminated',
  ].includes(e.type),
);
console.log('Sucesos:');
for (const e of notable) console.log(`  t${e.tick} ${JSON.stringify(e)}`);

const cell = (value: number): string => value.toFixed(0).padStart(3);
const row = (record: DailyRecord): string =>
  [
    String(record.day).padStart(3),
    ...ASPECTS.map((aspect) => {
      const { strength, social, supply } = record.matrix[aspect];
      return `${cell(strength)} ${cell(social)} ${cell(supply)}`;
    }),
    cell(record.total),
    cell(record.relative),
  ].join(' | ');

for (const nation of Object.values(state.nations)) {
  console.log(`\n${nation.name} (${nation.id})`);
  console.log(
    'Día | Militar F/S/Su | Territ. F/S/Su | Económ. F/S/Su | Geopol. F/S/Su | Tot | Rel',
  );
  for (const record of nation.history) console.log(row(record));
}
