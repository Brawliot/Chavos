/**
 * Tabla de equilibrio: enfrenta dos ejércitos en una provincia y simula hasta que acaba el combate.
 * Uso: npx tsx shared/scripts/balance.ts
 *
 * Salvo que se indique, 3 unidades contra 3 (aún no hay coste de producción definido).
 * Por defecto: formación línea, postura mantener, moral 100, suministro 100, llanura neutral.
 * La formación atrincherada empieza con el atrincheramiento completo salvo que se indique.
 * El bando A es 'azul' y el B es 'rojo'. Ambos tienen provincias propias vecinas a las que retirarse.
 * La fuerza final se mide al acabar la persecución (RULES.pursuitTicks ticks tras el combate).
 */
import {
  createArmy,
  createGame,
  FORMATIONS,
  POSTURES,
  RESOURCE_WEIGHTS,
  RESOURCES,
  RULES,
  simulate,
  TEST_SCENARIO,
  UNIT_TYPES,
  type Army,
  type BuildingType,
  type Formation,
  type GameEvent,
  type GameState,
  type NationId,
  type Posture,
  type Terrain,
  type UnitType,
} from '../src/index';
import { relation, setRelation } from '../src/relations';

const SEED = 42;
const PROVINCE = 'llanura-central';
const MAX_TICKS = 1000;

interface Side {
  units: UnitType[];
  formation?: Formation;
  posture?: Posture;
  morale?: number;
  entrenchment?: number;
  /** Sin suministro: su red queda aislada (capital en la isla) y empieza con suministro 0. */
  cutOff?: boolean;
}

interface Matchup {
  name: string;
  terrain?: Terrain;
  /** Dueño de la provincia (recibe el modificador defensivo del terreno). */
  owner?: NationId | null;
  buildings?: Partial<Record<BuildingType, number>>;
  a: Side;
  b: Side;
}

function buildArmy(id: string, owner: NationId, side: Side): Army {
  const formation = side.formation ?? 'line';
  return {
    ...createArmy(id, owner, PROVINCE, side.units),
    formation,
    posture: side.posture ?? 'hold',
    morale: side.morale ?? 100,
    supply: side.cutOff ? 0 : 100,
    entrenchment: side.entrenchment ?? (formation === 'entrenched' ? 1 : 0),
  };
}

function setup(m: Matchup, seed: number): GameState {
  const state = createGame(TEST_SCENARIO, seed);
  const province = state.provinces[PROVINCE];
  if (!province) throw new Error('Falta la provincia de batalla');
  province.terrain = m.terrain ?? 'plains';
  province.owner = m.owner ?? null;
  province.buildings = m.buildings ?? {};
  // Combate sin tecnologías: el escenario de prueba trae algunas.
  for (const nation of Object.values(state.nations)) {
    nation.techs = [];
    nation.queues.research = [];
  }
  state.armies = { A: buildArmy('A', 'azul', m.a), B: buildArmy('B', 'rojo', m.b) };
  if (m.a.cutOff) cutOff(state, 'azul');
  if (m.b.cutOff) cutOff(state, 'rojo');
  return state;
}

/**
 * Deja a la nación sin suministro: su capital pasa a la isla, que se queda sin puerto (si no, la
 * ruta marítima la uniría con el continente), y deja de tener aliados. Tampoco le quedan depósitos.
 */
function cutOff(state: GameState, nationId: NationId): void {
  const nation = state.nations[nationId];
  if (!nation) return;
  nation.capitals = ['isla'];
  for (const province of Object.values(state.provinces)) {
    if (province.owner !== nationId) continue;
    delete province.buildings.port;
    delete province.buildings.depot;
    province.depot = null;
  }
  for (const other of Object.keys(state.nations)) {
    if (other !== nationId && relation(state, nationId, other) === 'alliance') {
      setRelation(state, nationId, other, 'peace');
    }
  }
}

function strength(state: GameState, id: string): number {
  return state.armies[id]?.units.reduce((sum, u) => sum + u.strength, 0) ?? 0;
}

function outcome(events: GameEvent[], loser: string): string {
  const retreat = events.find((e) => e.type === 'armyRetreating' && e.armyId === loser);
  if (events.some((e) => e.type === 'armySurrendered' && e.armyId === loser)) return 'rendición';
  const destroyed = events.some((e) => e.type === 'armyDestroyed' && e.armyId === loser);
  if (retreat) return destroyed ? 'destruido en persecución' : 'retirada';
  return destroyed ? 'destruido' : '?';
}

function run(m: Matchup, seed = SEED): string[] {
  let state = setup(m, seed);
  const initialA = strength(state, 'A');
  const initialB = strength(state, 'B');
  const events: GameEvent[] = [];
  let end: GameEvent | undefined;

  while (state.tick < MAX_TICKS && !end) {
    const step = simulate(state, [], 1);
    state = step.state;
    events.push(...step.events);
    end = step.events.find((e) => e.type === 'combatEnded' && e.provinceId === PROVINCE);
  }
  const endTick = state.tick;
  if (end) {
    const pursuit = simulate(state, [], RULES.pursuitTicks);
    state = pursuit.state;
    events.push(...pursuit.events);
  }

  const winners = end?.type === 'combatEnded' ? end.winners : [];
  const winner = !end
    ? '—'
    : winners.includes('azul')
      ? 'A'
      : winners.includes('rojo')
        ? 'B'
        : 'nadie';
  const loser = winner === 'A' ? 'B' : 'A';
  const pct = (value: number, initial: number): string => `${Math.round((value / initial) * 100)}%`;
  const morale = (id: string): string => state.armies[id]?.morale.toFixed(0) ?? '—';

  return [
    m.name,
    winner,
    end ? String(endTick) : `>${MAX_TICKS}`,
    pct(strength(state, 'A'), initialA),
    pct(strength(state, 'B'), initialB),
    `${morale('A')} / ${morale('B')}`,
    end ? outcome(events, loser) : 'sin terminar',
  ];
}

const INF: UnitType[] = ['infantry', 'infantry', 'infantry'];
const ARM: UnitType[] = ['armor', 'armor', 'armor'];
const ART: UnitType[] = ['artillery', 'artillery', 'artillery'];

const matchups: Matchup[] = [];

for (const terrain of ['plains', 'forest', 'mountain', 'city'] as const) {
  matchups.push({
    name: `Inf (def.) vs Inf · ${terrain}`,
    terrain,
    owner: 'azul',
    a: { units: INF },
    b: { units: INF },
  });
}
for (const terrain of ['plains', 'forest'] as const) {
  matchups.push({
    name: `Inf (def.) vs Blind · ${terrain}`,
    terrain,
    owner: 'azul',
    a: { units: INF },
    b: { units: ARM },
  });
}
matchups.push({ name: 'Blind vs Art', a: { units: ARM }, b: { units: ART } });
matchups.push({
  name: 'Art+2 Inf vs 3 Inf',
  a: { units: ['artillery', 'infantry', 'infantry'] },
  b: { units: INF },
});

const formations = Object.keys(FORMATIONS) as Formation[];
formations.forEach((fa, i) => {
  for (const fb of formations.slice(i + 1)) {
    matchups.push({
      name: `Form. ${fa} vs ${fb}`,
      a: { units: INF, formation: fa },
      b: { units: INF, formation: fb },
    });
  }
});

// Triángulo de posturas (asalto > flanqueo > defensa > asalto) y mantener contra cada una.
const POSTURE_PAIRS: [Posture, Posture][] = [
  ['assault', 'flank'],
  ['flank', 'defend'],
  ['defend', 'assault'],
  ['hold', 'assault'],
  ['hold', 'flank'],
  ['hold', 'defend'],
];
if (POSTURE_PAIRS.flat().some((p) => !Object.hasOwn(POSTURES, p))) throw new Error('Postura');
for (const [pa, pb] of POSTURE_PAIRS) {
  matchups.push({
    name: `Post. ${pa} vs ${pb}`,
    a: { units: INF, posture: pa },
    b: { units: INF, posture: pb },
  });
}

matchups.push({
  name: 'Con suministro vs sin suministro',
  a: { units: INF },
  b: { units: INF, cutOff: true },
});
matchups.push({
  name: 'Moral 80 vs moral 40',
  a: { units: INF, morale: 80 },
  b: { units: INF, morale: 40 },
});

// Filas nuevas para las mecánicas añadidas.
matchups.push({
  name: '[nuevo] Form. line vs entrenched nivel 0',
  a: { units: INF },
  b: { units: INF, formation: 'entrenched', entrenchment: 0 },
});
matchups.push({ name: '[nuevo] 3 Art vs Inf line', a: { units: ART }, b: { units: INF } });
matchups.push({
  name: '[nuevo] 3 Art vs Inf dispersed',
  a: { units: ART },
  b: { units: INF, formation: 'dispersed' },
});
matchups.push({
  name: '[nuevo] Inf (def.) defend vs Inf · forest',
  terrain: 'forest',
  owner: 'azul',
  a: { units: INF, posture: 'defend' },
  b: { units: INF },
});
matchups.push({
  name: '[nuevo] Inf (def.) defend vs Inf · mountain',
  terrain: 'mountain',
  owner: 'azul',
  a: { units: INF, posture: 'defend' },
  b: { units: INF },
});
matchups.push({
  name: '[nuevo] Ejemplo 3 Inf vs 2 Blind (bosque)',
  terrain: 'forest',
  owner: 'azul',
  a: { units: INF, formation: 'entrenched', posture: 'defend', morale: 80 },
  b: { units: ['armor', 'armor'], formation: 'wedge', posture: 'assault', morale: 80 },
});

matchups.push({
  name: '[nuevo] 3 Art vs Inf wedge',
  a: { units: ART },
  b: { units: INF, formation: 'wedge' },
});
matchups.push({
  name: '[nuevo] Inf flank vs Inf entrenched (nivel 1)',
  a: { units: INF, posture: 'flank' },
  b: { units: INF, formation: 'entrenched', entrenchment: 1 },
});

function printTable(header: string[], rows: string[][]): void {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string =>
    `| ${cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(' | ')} |`;
  console.log(line(header));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  for (const row of rows) console.log(line(row));
}

printTable(
  ['Enfrentamiento (A vs B)', 'Gana', 'Ticks', 'Fuerza A', 'Fuerza B', 'Moral A/B', 'Final'],
  matchups.map((m) => run(m)),
);

// Comprobaciones sin depender de una semilla ni de qué bando actúa primero:
// cada enfrentamiento se juega con 20 semillas y en los dos lados (40 combates).
const SEEDS = 20;

interface DuelOptions {
  terrain?: Terrain;
  /** Quién es dueño de la provincia (el defensor); sin indicar, provincia neutral. */
  defender?: 'first' | 'second';
  buildings?: Partial<Record<BuildingType, number>>;
}

/** Victorias, empates y derrotas del primer ejército en 40 combates. */
function duel(first: Side, second: Side, options: DuelOptions = {}): [number, number, number] {
  const { terrain = 'plains', defender, buildings } = options;
  // El primero juega como A (azul) y luego como B (rojo); el defensor conserva la provincia.
  const owner = (firstIs: NationId, secondIs: NationId): NationId | null =>
    defender === 'first' ? firstIs : defender === 'second' ? secondIs : null;
  let wins = 0;
  let losses = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const asA = run(
      { name: '', terrain, buildings, owner: owner('azul', 'rojo'), a: first, b: second },
      seed,
    )[1];
    const asB = run(
      { name: '', terrain, buildings, owner: owner('rojo', 'azul'), a: second, b: first },
      seed,
    )[1];
    if (asA === 'A') wins++;
    if (asA === 'B') losses++;
    if (asB === 'B') wins++;
    if (asB === 'A') losses++;
  }
  return [wins, SEEDS * 2 - wins - losses, losses];
}

const triangleRows = POSTURE_PAIRS.map(([pa, pb]) => [
  `${pa} vs ${pb}`,
  ...duel({ units: INF, posture: pa }, { units: INF, posture: pb }).map(String),
]);
console.log();
printTable(
  ['Posturas (1.ª vs 2.ª, 3 inf cada uno)', 'Gana 1.ª', 'Empate', 'Gana 2.ª'],
  triangleRows,
);

// Superioridad numérica: 20 infanterías con la postura ganadora contra 23 (+15 %) y 26 (+30 %) con la perdedora.
const BASE = 20;
const TRIANGLE: [Posture, Posture][] = [
  ['assault', 'flank'],
  ['flank', 'defend'],
  ['defend', 'assault'],
];
const infantry = (count: number): UnitType[] => Array.from({ length: count }, () => 'infantry');
const numbersRows = TRIANGLE.flatMap(([winner, loser]) =>
  [23, 26].map((count) => {
    const [loserWins, draws, winnerWins] = duel(
      { units: infantry(count), posture: loser },
      { units: infantry(BASE), posture: winner },
    );
    return [
      `${count} ${loser} vs ${BASE} ${winner} (+${Math.round(((count - BASE) / BASE) * 100)} %)`,
      String(loserWins),
      String(draws),
      String(winnerWins),
    ];
  }),
);
console.log();
printTable(
  ['Más unidades con la postura perdedora', 'Gana el numeroso', 'Empate', 'Gana la postura'],
  numbersRows,
);

// Comparaciones a igual coste ponderado (RESOURCE_WEIGHTS): mismo presupuesto, 40 combates.
const BUDGET = 900;
const TERRAINS = ['plains', 'forest', 'mountain', 'city'] as const;
const SHORT: Record<UnitType, string> = {
  infantry: 'i',
  armor: 'b',
  artillery: 'a',
  mediumArmor: 'm',
};

const weightedCost = (unit: UnitType): number =>
  RESOURCES.reduce(
    (sum, resource) => sum + (UNIT_TYPES[unit].cost[resource] ?? 0) * RESOURCE_WEIGHTS[resource],
    0,
  );

interface Force {
  label: string;
  units: UnitType[];
}

/**
 * Ejército con ese presupuesto repartido según `shares` (fracción del coste de cada tipo).
 * Los tipos distintos de infantería se redondean; la infantería rellena lo que queda.
 */
function force(budget: number, shares: Partial<Record<UnitType, number>>): Force {
  const units: UnitType[] = [];
  let spent = 0;
  for (const unit of ['armor', 'artillery'] as const) {
    const count = Math.round(((shares[unit] ?? 0) * budget) / weightedCost(unit));
    for (let i = 0; i < count; i++) units.push(unit);
    spent += count * weightedCost(unit);
  }
  if (shares.infantry) {
    const count = Math.floor((budget - spent) / weightedCost('infantry'));
    for (let i = 0; i < count; i++) units.push('infantry');
    spent += count * weightedCost('infantry');
  }
  const counts = (['infantry', 'armor', 'artillery'] as const)
    .map((unit) => [units.filter((u) => u === unit).length, SHORT[unit]] as const)
    .filter(([count]) => count > 0)
    .map(([count, short]) => `${count}${short}`)
    .join('+');
  return { label: `${counts} (${Math.round(spent)})`, units };
}

const PURE: Record<'infantry' | 'armor' | 'artillery', Force> = {
  infantry: force(BUDGET, { infantry: 1 }),
  armor: force(BUDGET, { armor: 1 }),
  artillery: force(BUDGET, { artillery: 1 }),
};
const winsRow = (label: string, result: [number, number, number]): string[] => [
  label,
  ...result.map(String),
];

console.log();
console.log(
  `Coste ponderado por unidad: ${(['infantry', 'artillery', 'armor'] as const).map((u) => `${u} ${weightedCost(u)}`).join(', ')}. Presupuesto ${BUDGET}. i = infantería, b = blindados, a = artillería; entre paréntesis, el coste real.`,
);

// 1. Tipos puros en campo abierto (neutral) y con la infantería defendiendo su provincia.
const pureRows = (['armor', 'artillery'] as const).flatMap((other) =>
  TERRAINS.flatMap((terrain) =>
    (['neutral', 'inf. defiende'] as const).map((mode) =>
      winsRow(
        `${PURE.infantry.label} vs ${PURE[other].label} · ${terrain} ${mode}`,
        duel(
          { units: PURE.infantry.units },
          { units: PURE[other].units },
          { terrain, defender: mode === 'neutral' ? undefined : 'first' },
        ),
      ),
    ),
  ),
);
for (const terrain of TERRAINS) {
  pureRows.push(
    winsRow(
      `${PURE.armor.label} vs ${PURE.artillery.label} · ${terrain} neutral`,
      duel({ units: PURE.armor.units }, { units: PURE.artillery.units }, { terrain }),
    ),
  );
}
printTable(['Puros a igual coste (1.º vs 2.º)', 'Gana 1.º', 'Empate', 'Gana 2.º'], pureRows);

// 2. Asalto a una posición fortificada: infantería atrincherada al máximo con fortificación 2.
const DEFENDER: Side = { units: PURE.infantry.units, formation: 'entrenched', entrenchment: 1 };
const ATTACKS: [string, Partial<Record<UnitType, number>>][] = [
  ['solo infantería', { infantry: 1 }],
  ['2/3 inf + 1/3 artillería', { infantry: 2 / 3, artillery: 1 / 3 }],
  ['2/3 inf + 1/3 blindados', { infantry: 2 / 3, armor: 1 / 3 }],
];
const fortRows = [1, 1.2, 1.3, 1.5].flatMap((ratio) =>
  ATTACKS.map(([name, shares]) => {
    const attacker = force(BUDGET * ratio, shares);
    return winsRow(
      `${name}: ${attacker.label} vs ${PURE.infantry.label} fort. (×${ratio} presupuesto)`,
      duel({ units: attacker.units }, DEFENDER, {
        defender: 'second',
        buildings: { fortification: 2 },
      }),
    );
  }),
);
console.log();
printTable(['Ataque a posición fortificada', 'Gana atacante', 'Empate', 'Gana defensor'], fortRows);

// 3. Ejércitos mixtos contra puros, en campo abierto.
const MIXES: [string, Partial<Record<UnitType, number>>][] = [
  ['2/3 inf + 1/3 blind.', { infantry: 2 / 3, armor: 1 / 3 }],
  ['2/3 inf + 1/3 art.', { infantry: 2 / 3, artillery: 1 / 3 }],
  ['1/3 de cada', { infantry: 1 / 3, armor: 1 / 3, artillery: 1 / 3 }],
];
const mixedRows = MIXES.flatMap(([name, shares]) => {
  const mix = force(BUDGET, shares);
  return (['infantry', 'armor', 'artillery'] as const).flatMap((pure) =>
    TERRAINS.map((terrain) =>
      winsRow(
        `${name} ${mix.label} vs ${PURE[pure].label} · ${terrain}`,
        duel({ units: mix.units }, { units: PURE[pure].units }, { terrain }),
      ),
    ),
  );
});
console.log();
printTable(['Mixto vs puro (neutral)', 'Gana mixto', 'Empate', 'Gana puro'], mixedRows);
