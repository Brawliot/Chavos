/**
 * Partidas completas del escenario de prueba jugadas por bots, sin interfaz.
 *
 * Uso:
 *   npx tsx shared/scripts/fullgame.ts [--seed 1] [--days 60] [--every 6]
 *       [--personalities azul=aggressive,rojo=defensive,...]
 *   npx tsx shared/scripts/fullgame.ts --games 100 [--seed 1] [--days 60]
 *
 * Con una partida muestra el resultado, la duración, la evolución por semana y los eventos
 * importantes. Con --games N juega N partidas con semillas consecutivas y personalidades al azar
 * (de la semilla) y muestra estadísticas agregadas.
 */
import { performance } from 'node:perf_hooks';
import {
  playMatch,
  RESOURCES,
  TEST_SCENARIO,
  type GameEvent,
  type GameState,
  type NationId,
  type Order,
  type Personality,
  type Resource,
} from '../src/index';

const PERSONALITY_LIST: Personality[] = ['aggressive', 'defensive', 'economic'];
const TICKS_PER_WEEK = 24 * 7;
const IMPORTANT = new Set<GameEvent['type']>([
  'warDeclared',
  'treatySigned',
  'armisticeEnded',
  'allianceBroken',
  'sideSwitched',
  'provinceConquered',
  'nationEliminated',
]);

// ---------------------------------------------------------------- opciones

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const seed = Number(option('seed') ?? 1);
const days = Number(option('days') ?? 60);
const games = Number(option('games') ?? 1);
const every = option('every');

function randomPersonalities(gameSeed: number): Record<NationId, Personality> {
  let s = (gameSeed * 2654435761) >>> 0;
  const next = () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
  const result: Record<NationId, Personality> = {};
  for (const nation of TEST_SCENARIO.nations) {
    result[nation.id] = PERSONALITY_LIST[Math.floor(next() * 3)] ?? 'defensive';
  }
  return result;
}

function parsePersonalities(text: string | undefined, gameSeed: number) {
  const result = randomPersonalities(gameSeed);
  for (const pair of text?.split(',') ?? []) {
    const [nation, personality] = pair.split('=');
    if (nation && PERSONALITY_LIST.includes(personality as Personality)) {
      result[nation] = personality as Personality;
    }
  }
  return result;
}

// ---------------------------------------------------------------- una partida

interface WeekRecord {
  week: number;
  nations: Record<NationId, { relative: number; provinces: number; units: number }>;
}

interface GameSummary {
  seed: number;
  personalities: Record<NationId, Personality>;
  state: GameState;
  ms: number;
  weeks: WeekRecord[];
  important: GameEvent[];
  conquests: number;
  combats: number;
  eliminations: number;
  rejected: number;
  orders: Map<string, number>;
  /** Suma de existencias diarias de cada recurso (todas las naciones vivas) y muestras. */
  stock: Record<Resource, number>;
  /** Muestras diarias en las que una nación viva tenía el recurso por debajo de un día de gasto. */
  short: Record<Resource, number>;
  samples: number;
}

function orderKey(order: Order): string {
  switch (order.type) {
    case 'queueAction':
      return order.actionType === 'spyMission'
        ? `spyMission:${order.data.mission}`
        : order.actionType === 'build'
          ? `build:${order.data.building}`
          : order.actionType;
    case 'proposeTreaty':
      return `proposeTreaty:${order.treaty}`;
    case 'respondTreaty':
      return `respondTreaty:${order.accept ? 'accept' : 'reject'}`;
    default:
      return order.type;
  }
}

function zero(): Record<Resource, number> {
  return { money: 0, food: 0, oil: 0, steel: 0, manpower: 0 };
}

function snapshot(state: GameState, week: number): WeekRecord {
  const nations: WeekRecord['nations'] = {};
  for (const nation of Object.values(state.nations)) {
    nations[nation.id] = {
      relative: nation.indicators.relative,
      provinces: Object.values(state.provinces).filter((p) => p.owner === nation.id).length,
      units: Object.values(state.armies)
        .filter((a) => a.owner === nation.id)
        .reduce((sum, a) => sum + a.units.length, 0),
    };
  }
  return { week, nations };
}

function playOne(gameSeed: number, personalities: Record<NationId, Personality>): GameSummary {
  const summary: GameSummary = {
    seed: gameSeed,
    personalities,
    state: undefined as unknown as GameState,
    ms: 0,
    weeks: [],
    important: [],
    conquests: 0,
    combats: 0,
    eliminations: 0,
    rejected: 0,
    orders: new Map(),
    stock: zero(),
    short: zero(),
    samples: 0,
  };
  const start = performance.now();
  summary.state = playMatch(
    {
      scenario: TEST_SCENARIO,
      seed: gameSeed,
      days,
      bots: personalities,
      overrides: every ? { thinkEveryTicks: Number(every) } : undefined,
    },
    {
      onOrders: (_nation, orders) => {
        for (const order of orders) {
          const key = orderKey(order);
          summary.orders.set(key, (summary.orders.get(key) ?? 0) + 1);
        }
      },
      onStep: (state, events) => {
        for (const event of events) {
          if (event.type === 'orderRejected') {
            summary.rejected++;
            console.error(
              `Orden rechazada (semilla ${gameSeed}, tick ${event.tick}, ${event.nationId}): ${event.reason} ${JSON.stringify(event.order)}`,
            );
          }
          if (event.type === 'provinceConquered') summary.conquests++;
          if (event.type === 'combatStarted') summary.combats++;
          if (event.type === 'nationEliminated') summary.eliminations++;
          if (IMPORTANT.has(event.type)) summary.important.push(event);
        }
        if (state.tick > 0 && state.tick % TICKS_PER_WEEK === 0 && events.length >= 0) {
          if (summary.weeks.at(-1)?.week !== state.tick / TICKS_PER_WEEK) {
            summary.weeks.push(snapshot(state, state.tick / TICKS_PER_WEEK));
          }
        }
        if (state.tick % 24 === 0) {
          for (const nation of Object.values(state.nations)) {
            if (nation.eliminatedAt !== null) continue;
            summary.samples++;
            for (const resource of RESOURCES) {
              summary.stock[resource] += nation.resources[resource];
              if (nation.resources[resource] < nation.economy.expenses[resource] * 24) {
                summary.short[resource]++;
              }
            }
          }
        }
      },
    },
  );
  summary.ms = performance.now() - start;
  return summary;
}

// ---------------------------------------------------------------- informes

const fmt = (n: number, digits = 0) => n.toFixed(digits);
const pct = (n: number, total: number) => `${total === 0 ? 0 : Math.round((100 * n) / total)} %`;

function describe(event: GameEvent): string {
  const day = `día ${fmt(event.tick / 24, 1).padStart(5)}`;
  switch (event.type) {
    case 'warDeclared':
      return `${day}  ${event.by} declara la guerra a ${event.target}`;
    case 'treatySigned':
      return `${day}  ${event.treaty}: ${event.nations.join(' + ')}`;
    case 'armisticeEnded':
      return `${day}  fin del armisticio: ${event.nations.join(' + ')} (vuelven a la guerra)`;
    case 'allianceBroken':
      return `${day}  alianza rota (${event.reason}): ${event.nations.join(' + ')}`;
    case 'sideSwitched':
      return `${day}  ${event.nationId} cambia de bando: ${event.from} → ${event.to}`;
    case 'provinceConquered':
      return `${day}  ${event.to} conquista ${event.provinceId} (de ${event.from ?? 'nadie'})`;
    case 'nationEliminated':
      return `${day}  ${event.nationId} queda eliminada`;
    default:
      return `${day}  ${event.type}`;
  }
}

function reportOne(game: GameSummary): void {
  const result = game.state.result;
  console.log(`== Partida (semilla ${game.seed}, ${days} días máximo)`);
  console.log(
    'Personalidades:',
    Object.entries(game.personalities)
      .map(([n, p]) => `${n}=${p}`)
      .join(', '),
  );
  if (!result) return;
  console.log(
    `Fin: ${result.reason} en el día ${fmt(result.tick / 24, 1)} (${result.tick} ticks), ` +
      `${fmt(game.ms)} ms de cálculo`,
  );
  console.log(`Coalición ganadora: ${result.winners.join(' + ')} (mejor: ${result.best})`);
  console.log(
    'Coaliciones:',
    result.coalitions.map((c) => `${c.nations.join('+')} ${fmt(c.score)}`).join(' | '),
  );
  console.log('Ranking:');
  result.ranking.forEach((r, i) =>
    console.log(
      `  ${i + 1}. ${r.nationId.padEnd(6)} relativa ${fmt(r.relative).padStart(4)}  total ${fmt(r.total).padStart(3)}${r.eliminated ? '  (eliminada)' : ''}`,
    ),
  );
  console.log('\nEvolución por semana (puntuación relativa / provincias / unidades):');
  const nations = Object.keys(game.state.nations);
  console.log(`  sem  ${nations.map((n) => n.padEnd(14)).join('')}`);
  for (const week of [...game.weeks, snapshot(game.state, game.state.tick / TICKS_PER_WEEK)]) {
    const cells = nations.map((n) => {
      const c = week.nations[n];
      return c ? `${fmt(c.relative)}/${c.provinces}/${c.units}`.padEnd(14) : ''.padEnd(14);
    });
    console.log(`  ${fmt(week.week, 1).padStart(4)} ${cells.join('')}`);
  }
  console.log('\nEventos importantes:');
  for (const event of game.important) console.log(`  ${describe(event)}`);
  console.log(
    `\nCombates: ${game.combats}, conquistas: ${game.conquests}, eliminaciones: ${game.eliminations}, órdenes rechazadas: ${game.rejected}`,
  );
  console.log(
    'Órdenes:',
    [...game.orders]
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k} ${v}`)
      .join(', '),
  );
}

function reportMany(list: GameSummary[], ms: number): void {
  const n = list.length;
  console.log(
    `== ${n} partidas de ${days} días: ${fmt(ms / 1000, 1)} s (${fmt(ms / n)} ms por partida)`,
  );

  const wins = new Map<string, [number, number]>();
  const bump = (key: string, won: boolean) => {
    const [w, t] = wins.get(key) ?? [0, 0];
    wins.set(key, [w + Number(won), t + 1]);
  };
  const reasons = new Map<string, number>();
  let ticks = 0;
  for (const game of list) {
    const result = game.state.result;
    if (!result) continue;
    reasons.set(result.reason, (reasons.get(result.reason) ?? 0) + 1);
    ticks += result.tick;
    for (const [nation, personality] of Object.entries(game.personalities)) {
      const won = result.winners.includes(nation);
      bump(`nación ${nation}`, won);
      bump(`personalidad ${personality}`, won);
      if (game.state.nations[nation]?.playable)
        bump(`mejor jugador: ${nation}`, result.best === nation);
      bump(`mejor jugador: ${personality}`, result.best === nation);
      const eliminated = game.state.nations[nation]?.eliminatedAt !== null;
      bump(`eliminada: ${nation}`, eliminated);
    }
  }
  console.log('\nVictorias (está en la coalición ganadora):');
  for (const [key, [w, t]] of wins)
    if (!key.startsWith('mejor') && !key.startsWith('elim'))
      console.log(`  ${key.padEnd(26)} ${pct(w, t).padStart(5)}  (${w}/${t})`);
  console.log('Mejor jugador de la coalición ganadora:');
  for (const [key, [w, t]] of wins)
    if (key.startsWith('mejor'))
      console.log(`  ${key.padEnd(26)} ${pct(w, t).padStart(5)}  (${w}/${t})`);
  console.log('Eliminaciones por nación:');
  for (const [key, [w, t]] of wins)
    if (key.startsWith('elim')) console.log(`  ${key.padEnd(26)} ${pct(w, t).padStart(5)}`);

  console.log('\nMotivo del fin:', [...reasons].map(([r, c]) => `${r} ${pct(c, n)}`).join(', '));
  console.log(`Duración media: ${fmt(ticks / n / 24, 1)} días`);
  const durations = list.map((g) => (g.state.result?.tick ?? 0) / 24).sort((a, b) => a - b);
  console.log(
    `Duración (días): mín ${fmt(durations[0] ?? 0, 1)}, mediana ${fmt(durations[Math.floor(n / 2)] ?? 0, 1)}, máx ${fmt(durations.at(-1) ?? 0, 1)}`,
  );

  const avg = (f: (g: GameSummary) => number) => fmt(list.reduce((s, g) => s + f(g), 0) / n, 1);
  console.log(
    `Por partida: ${avg((g) => g.conquests)} provincias cambian de manos, ${avg((g) => g.combats)} combates, ` +
      `${avg((g) => g.eliminations)} eliminaciones, ${avg((g) => g.important.filter((e) => e.type === 'sideSwitched').length)} cambios de bando, ` +
      `${avg((g) => g.important.filter((e) => e.type === 'warDeclared').length)} declaraciones de guerra, ` +
      `${avg((g) => g.important.filter((e) => e.type === 'treatySigned').length)} tratados`,
  );
  console.log(
    `Sin mejor jugador (gana una coalición sin naciones jugables): ${list.filter((g) => g.state.result?.best === null).length}`,
  );
  console.log(
    `Alianzas rotas por guerra o cambio de bando: ${avg((g) => g.important.filter((e) => e.type === 'allianceBroken').length)} por partida`,
  );
  console.log(`Órdenes rechazadas en total: ${list.reduce((s, g) => s + g.rejected, 0)}`);

  // Día en que se decide: primera conquista de una capital.
  const capitals = new Set(TEST_SCENARIO.nations.flatMap((nation) => nation.capitals));
  const firstCapital = list
    .map(
      (g) =>
        g.important.find((e) => e.type === 'provinceConquered' && capitals.has(e.provinceId))?.tick,
    )
    .filter((t): t is number => t !== undefined);
  console.log(
    `Primera capital conquistada: en ${pct(firstCapital.length, n)} de las partidas, día medio ${fmt(firstCapital.reduce((s, t) => s + t, 0) / Math.max(1, firstCapital.length) / 24, 1)}`,
  );

  console.log('\nRecursos (media diaria por nación viva | % de días con menos de 1 día de gasto):');
  const samples = list.reduce((s, g) => s + g.samples, 0);
  for (const resource of RESOURCES) {
    const stock = list.reduce((s, g) => s + g.stock[resource], 0) / samples;
    const short = list.reduce((s, g) => s + g.short[resource], 0);
    console.log(
      `  ${resource.padEnd(9)} ${fmt(stock).padStart(7)}   ${pct(short, samples).padStart(5)}`,
    );
  }

  const orders = new Map<string, number>();
  for (const game of list)
    for (const [k, v] of game.orders) orders.set(k, (orders.get(k) ?? 0) + v);
  console.log('\nÓrdenes por partida (media):');
  for (const [k, v] of [...orders].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k.padEnd(28)} ${fmt(v / n, 1).padStart(7)}`);
  }
}

// ---------------------------------------------------------------- main

if (games <= 1) {
  reportOne(playOne(seed, parsePersonalities(option('personalities'), seed)));
} else {
  const start = performance.now();
  const list: GameSummary[] = [];
  for (let i = 0; i < games; i++) list.push(playOne(seed + i, randomPersonalities(seed + i)));
  reportMany(list, performance.now() - start);
}
