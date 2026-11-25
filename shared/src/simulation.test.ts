import { describe, expect, it } from 'vitest';
import { RULES } from './data/rules';
import { createArmy, createGame } from './game';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import { validateOrder } from './orders';
import { effectMultiplier, formationModifier, pursuitFactor } from './rules/combat';
import type { Army, GameState, NationOrder, Order, Province, Terrain, UnitType } from './types';
import { viewFor } from './view';
import { totalStrength } from './world';

function newGame(seed = 42): GameState {
  return createGame(TEST_SCENARIO, seed);
}

/** Partida del escenario de prueba con solo los ejércitos indicados. */
function battle(armies: Army[]): GameState {
  const state = newGame();
  state.armies = {};
  for (const army of armies) state.armies[army.id] = army;
  return state;
}

function armyOf(state: GameState, id: string): Army {
  const army = state.armies[id];
  if (!army) throw new Error(`No existe el ejército ${id}`);
  return army;
}

function move(nationId: string, armyId: string, to: string): NationOrder {
  return { nationId, order: { type: 'move', armyId, to } };
}

const WAR_ORDERS: NationOrder[] = [
  move('azul', 'azul-2', 'capital-roja'),
  move('azul', 'azul-1', 'llanura-central'),
  { nationId: 'azul', order: { type: 'setPosture', armyId: 'azul-1', posture: 'assault' } },
  move('rojo', 'rojo-1', 'llanura-central'),
  move('rojo', 'rojo-2', 'capital-azul'),
];

describe('determinismo', () => {
  it('misma semilla y órdenes dan el mismo estado', () => {
    const a = simulate(newGame(), WAR_ORDERS, 500);
    const b = simulate(newGame(), WAR_ORDERS, 500);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.events.some((e) => e.type === 'combatStarted')).toBe(true);
  });

  it('simular por tramos da lo mismo que de una vez', () => {
    const whole = simulate(newGame(), WAR_ORDERS, 500).state;
    const first = simulate(newGame(), WAR_ORDERS, 200).state;
    expect(simulate(first, [], 300).state).toEqual(whole);
  });

  it('otra semilla cambia el resultado del combate', () => {
    const a = simulate(newGame(1), WAR_ORDERS, 500).state;
    const b = simulate(newGame(2), WAR_ORDERS, 500).state;
    expect(a).not.toEqual(b);
  });

  it('no muta el estado de entrada', () => {
    const input = newGame();
    const before = JSON.stringify(input);
    simulate(input, WAR_ORDERS, 100);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('movimiento', () => {
  // capital-azul -> llanura-central (90 km) -> llanura-norte (90 km), ambas llanura.
  // Infantería en línea: 4 km/tick => 23 ticks por tramo.
  it('sigue la ruta más corta y llega en el tick esperado', () => {
    const start = simulate(newGame(), [move('azul', 'azul-1', 'llanura-norte')], 0).state;
    expect(armyOf(start, 'azul-1').path).toEqual(['llanura-central', 'llanura-norte']);

    const at45 = simulate(start, [], 45);
    expect(armyOf(at45.state, 'azul-1').province).toBe('llanura-central');

    const at46 = simulate(start, [], 46);
    expect(armyOf(at46.state, 'azul-1').province).toBe('llanura-norte');
    expect(at46.events).toContainEqual({
      type: 'armyArrived',
      tick: 46,
      armyId: 'azul-1',
      nationId: 'azul',
      provinceId: 'llanura-norte',
    });
  });

  it('la columna es más rápida (6 km/tick => 15 ticks por tramo)', () => {
    const orders: NationOrder[] = [
      { nationId: 'azul', order: { type: 'setFormation', armyId: 'azul-1', formation: 'column' } },
      move('azul', 'azul-1', 'llanura-norte'),
    ];
    expect(armyOf(simulate(newGame(), orders, 29).state, 'azul-1').province).toBe(
      'llanura-central',
    );
    expect(armyOf(simulate(newGame(), orders, 30).state, 'azul-1').province).toBe('llanura-norte');
  });

  it('stop cancela el movimiento', () => {
    const moving = simulate(newGame(), [move('azul', 'azul-1', 'llanura-norte')], 10).state;
    const stopped = simulate(
      moving,
      [{ nationId: 'azul', order: { type: 'stop', armyId: 'azul-1' } }],
      50,
    );
    expect(armyOf(stopped.state, 'azul-1').province).toBe('capital-azul');
    expect(armyOf(stopped.state, 'azul-1').path).toEqual([]);
  });
});

describe('combate', () => {
  it('los blindados ganan a la infantería en llanura', () => {
    const state = battle([
      createArmy('blindados', 'azul', 'llanura-central', ['armor', 'armor']),
      createArmy('infanteria', 'rojo', 'llanura-central', ['infantry', 'infantry']),
    ]);
    const { state: end, events } = simulate(state, [], 100);

    expect(events.some((e) => e.type === 'combatStarted')).toBe(true);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'combatEnded',
        provinceId: 'llanura-central',
        winners: ['azul'],
      }),
    );
    expect(end.armies['infanteria']?.province).not.toBe('llanura-central');
    expect(totalStrength(armyOf(end, 'blindados'))).toBeGreaterThan(0.8 * 300);
  });

  it('la defensa atrincherada resiste mejor que en línea', () => {
    const defenderLossIn3Ticks = (formation: Army['formation']): number => {
      const state = battle([
        createArmy('atacante', 'azul', 'llanura-central', ['armor', 'armor']),
        {
          ...createArmy('defensor', 'rojo', 'llanura-central', ['infantry', 'infantry']),
          formation,
          entrenchment: 1,
        },
      ]);
      return 200 - totalStrength(armyOf(simulate(state, [], 3).state, 'defensor'));
    };
    // damageTaken 0,7 con el atrincheramiento completo.
    expect(defenderLossIn3Ticks('entrenched')).toBeLessThan(0.8 * defenderLossIn3Ticks('line'));
  });

  it('con moral baja se retira a una provincia propia vecina en columna', () => {
    const state = battle([
      createArmy('azul', 'azul', 'llanura-central', ['infantry']),
      { ...createArmy('rojo', 'rojo', 'llanura-central', ['infantry']), morale: 15 },
    ]);
    const first = simulate(state, [], 1);
    expect(first.events).toContainEqual({
      type: 'armyRetreating',
      tick: 1,
      armyId: 'rojo',
      nationId: 'rojo',
      from: 'llanura-central',
      to: 'capital-roja',
    });
    expect(armyOf(first.state, 'rojo').retreat).toEqual({ ticks: 0 });
    expect(armyOf(first.state, 'rojo').formation).toBe('column');

    // Empieza a moverse en el tick 2. 100 km a 4 × 1,5 (columna) × 0,9 (ciudad) = 5,4 km/tick
    // => 19 ticks de marcha, llega en el tick 20 y deja de estar en retirada.
    expect(armyOf(simulate(state, [], 19).state, 'rojo').province).toBe('llanura-central');
    const arrived = simulate(state, [], 20).state;
    expect(armyOf(arrived, 'rojo').province).toBe('capital-roja');
    expect(armyOf(arrived, 'rojo').retreat).toBeNull();
  });

  it('con moral baja y sin retirada posible se rinde', () => {
    const state = battle([
      createArmy('azul', 'azul', 'capital-azul', ['infantry', 'infantry']),
      { ...createArmy('rojo', 'rojo', 'capital-azul', ['infantry']), morale: 15 },
    ]);
    const { state: end, events } = simulate(state, [], 1);
    expect(end.armies['rojo']).toBeUndefined();
    expect(events).toContainEqual({
      type: 'armySurrendered',
      tick: 1,
      armyId: 'rojo',
      nationId: 'rojo',
      provinceId: 'capital-azul',
    });
  });
});

describe('retirada', () => {
  it('rompe el combate y gana el bando que se queda', () => {
    const state = battle([
      createArmy('azul', 'azul', 'llanura-central', ['infantry']),
      { ...createArmy('rojo', 'rojo', 'llanura-central', ['infantry']), morale: 15 },
    ]);
    const { events } = simulate(state, [], 1);
    expect(events).toContainEqual({
      type: 'combatEnded',
      tick: 1,
      provinceId: 'llanura-central',
      winners: ['azul'],
    });
  });

  it('es una orden (sin destino: la provincia propia vecina más cercana), no una postura', () => {
    const state = battle([
      createArmy('azul', 'azul', 'llanura-central', ['infantry']),
      createArmy('rojo', 'rojo', 'llanura-central', ['infantry']),
    ]);
    const posture = JSON.parse(
      '{"type":"setPosture","armyId":"rojo","posture":"retreat"}',
    ) as Order;
    expect(validateOrder(state, 'rojo', posture).ok).toBe(false);

    const ordered = simulate(
      state,
      [{ nationId: 'rojo', order: { type: 'retreat', armyId: 'rojo' } }],
      0,
    );
    expect(armyOf(ordered.state, 'rojo').path).toEqual(['capital-roja']);
    expect(armyOf(ordered.state, 'rojo').retreat).toEqual({ ticks: 0 });

    const toSouth = simulate(
      state,
      [{ nationId: 'rojo', order: { type: 'retreat', armyId: 'rojo', to: 'montes-sur' } }],
      0,
    );
    expect(armyOf(toSouth.state, 'rojo').path).toEqual(['montes-sur']);

    // En retirada solo se acepta otra orden de retirada.
    expect(validateOrder(ordered.state, 'rojo', { type: 'stop', armyId: 'rojo' }).ok).toBe(false);
  });

  it('rechaza destinos que no son una provincia propia vecina sin combate', () => {
    const state = battle([
      createArmy('azul', 'azul', 'llanura-central', ['infantry']),
      createArmy('rojo', 'rojo', 'llanura-central', ['infantry']),
      createArmy('azul-sur', 'azul', 'montes-sur', ['infantry']),
    ]);
    const retreatTo = (to: string) =>
      validateOrder(state, 'rojo', { type: 'retreat', armyId: 'rojo', to }).ok;
    expect(retreatTo('capital-azul')).toBe(false); // ajena
    expect(retreatTo('costa-este')).toBe(false); // propia pero no vecina
    expect(retreatTo('isla')).toBe(false); // propia, inalcanzable
    expect(retreatTo('montes-sur')).toBe(false); // propia y vecina, pero con enemigos
    expect(retreatTo('capital-roja')).toBe(true);
  });

  it('la persecución solo hace daño durante los primeros RULES.pursuitTicks ticks', () => {
    let state = battle([
      createArmy('azul', 'azul', 'llanura-central', ['armor']),
      { ...createArmy('rojo', 'rojo', 'llanura-central', ['infantry', 'infantry']), morale: 15 },
    ]);
    const strengths: number[] = [];
    for (let tick = 1; tick <= 8; tick++) {
      state = simulate(state, [], 1).state;
      strengths.push(totalStrength(armyOf(state, 'rojo')));
    }
    // Tick 1: combate y retirada. Ticks 2-4: persecución. Desde el 5: ya no recibe daño.
    for (let i = 1; i <= RULES.pursuitTicks; i++) {
      expect(strengths[i]).toBeLessThan(strengths[i - 1] ?? 0);
    }
    expect(new Set(strengths.slice(RULES.pursuitTicks)).size).toBe(1);
    expect(armyOf(state, 'rojo').province).toBe('llanura-central');
  });

  it('el perseguidor más rápido hace más daño de persecución (con tope)', () => {
    const world = newGame();
    const fleeing = { ...createArmy('f', 'rojo', 'x', ['infantry']), retreat: { ticks: 1 } };
    fleeing.formation = 'column'; // 4 × 1,5 = 6 km/tick
    const armor = createArmy('a', 'azul', 'x', ['armor']); // 8 km/tick
    const infantry = createArmy('i', 'azul', 'x', ['infantry']); // 4 km/tick
    expect(pursuitFactor(world, armor, fleeing, 'plains')).toBeCloseTo(8 / 6);
    expect(pursuitFactor(world, infantry, fleeing, 'plains')).toBeCloseTo(4 / 6);
    const slow = { ...createArmy('s', 'rojo', 'x', ['artillery']), retreat: { ticks: 1 } };
    slow.formation = 'column'; // 4,5 km/tick; blindados en columna: 12 => 2,67 => tope 2
    expect(pursuitFactor(world, { ...armor, formation: 'column' }, slow, 'plains')).toBe(
      RULES.pursuitMaxFactor,
    );
    // Contra quien no se retira no hay factor de persecución.
    expect(pursuitFactor(world, armor, infantry, 'plains')).toBe(1);

    // En combate real: el mismo blindado persiguiendo hace más daño que la infantería.
    const pursuitDamage = (pursuer: Army): number => {
      const start = battle([
        pursuer,
        { ...createArmy('rojo', 'rojo', 'llanura-central', ['infantry']), morale: 15 },
      ]);
      const afterRetreat = simulate(start, [], 1).state;
      const before = totalStrength(armyOf(afterRetreat, 'rojo'));
      return before - totalStrength(armyOf(simulate(afterRetreat, [], 1).state, 'rojo'));
    };
    // El blindado hace 6 de daño base a sin blindaje y la infantería 3: sin persecución la
    // relación sería ~2 × 1,2 (llanura); con ella se multiplica además por (8/6) / (4/6) = 2.
    const ratio =
      pursuitDamage(createArmy('azul', 'azul', 'llanura-central', ['armor'])) /
      pursuitDamage(createArmy('azul', 'azul', 'llanura-central', ['infantry']));
    expect(ratio).toBeGreaterThan(2 * 1.2 * 1.5);
  });

  it('ya no se gana por huir más despacio', () => {
    // El ejemplo de la revisión: 3 inf atrincheradas en su bosque contra 2 blindados.
    const start = battle([
      {
        ...createArmy('inf', 'azul', 'llanura-central', ['infantry', 'infantry', 'infantry']),
        formation: 'entrenched',
        entrenchment: 1,
        posture: 'defend',
        morale: 80,
      },
      {
        ...createArmy('tanks', 'rojo', 'llanura-central', ['armor', 'armor']),
        formation: 'wedge',
        posture: 'assault',
        morale: 80,
      },
    ]);
    const province = start.provinces['llanura-central'];
    if (province) {
      province.terrain = 'forest';
      province.owner = 'azul';
    }
    const { events } = simulate(start, [], 200);
    const end = events.find((e) => e.type === 'combatEnded');
    if (end?.type !== 'combatEnded') throw new Error('El combate no terminó');

    const atEnd = simulate(start, [], end.tick).state;
    const here = Object.values(atEnd.armies).filter((a) => a.province === 'llanura-central');
    const winners = here.filter((a) => a.retreat === null);
    expect(winners.length).toBeGreaterThan(0);
    for (const army of winners) {
      expect(end.winners).toContain(army.owner);
    }
  });
});

describe('atrincheramiento', () => {
  it('sube durante RULES.entrenchTicks quieto y vuelve a 0 al moverse', () => {
    const orders: NationOrder[] = [
      {
        nationId: 'azul',
        order: { type: 'setFormation', armyId: 'azul-1', formation: 'entrenched' },
      },
    ];
    const half = simulate(newGame(), orders, RULES.entrenchTicks / 2).state;
    expect(armyOf(half, 'azul-1').entrenchment).toBeCloseTo(0.5);
    const full = simulate(half, [], RULES.entrenchTicks).state;
    expect(armyOf(full, 'azul-1').entrenchment).toBe(1);
    const moved = simulate(full, [move('azul', 'azul-1', 'llanura-central')], 1).state;
    expect(armyOf(moved, 'azul-1').entrenchment).toBe(0);
  });

  it('no crece en combate, pero se mantiene', () => {
    const state = battle([
      createArmy('azul', 'azul', 'llanura-central', ['infantry']),
      {
        ...createArmy('rojo', 'rojo', 'llanura-central', ['infantry', 'infantry']),
        formation: 'entrenched',
        entrenchment: 0.5,
      },
    ]);
    const after = simulate(state, [], 5).state;
    expect(armyOf(after, 'rojo').retreat).toBeNull();
    expect(armyOf(after, 'rojo').entrenchment).toBe(0.5);
  });

  it('el efecto se aplica según el nivel', () => {
    const army = {
      ...createArmy('a', 'azul', 'x', ['infantry']),
      formation: 'entrenched' as const,
    };
    expect(formationModifier({ ...army, entrenchment: 0 }, 'damageTaken')).toBe(1);
    expect(formationModifier({ ...army, entrenchment: 0.5 }, 'damageTaken')).toBeCloseTo(0.85);
    expect(formationModifier({ ...army, entrenchment: 1 }, 'damageTaken')).toBeCloseTo(0.7);
    expect(formationModifier({ ...army, entrenchment: 1 }, 'attack')).toBeCloseTo(0.9);
  });
});

describe('efectos especiales', () => {
  /** Daño que recibe `defender` en un tick a manos de `attacker` (mismo RNG en cada llamada). */
  function lossIn1Tick(
    attacker: Army,
    defender: Army,
    terrain: Terrain = 'plains',
    buildings: Province['buildings'] = {},
  ): number {
    const state = battle([attacker, defender]);
    const province = state.provinces['llanura-central'];
    if (province) {
      province.terrain = terrain;
      province.owner = defender.owner;
      province.buildings = buildings;
    }
    const before = totalStrength(defender);
    return before - totalStrength(armyOf(simulate(state, [], 1).state, defender.id));
  }
  const red = (patch: Partial<Army>): Army => ({
    ...createArmy('rojo', 'rojo', 'llanura-central', ['infantry']),
    ...patch,
  });
  const blue = (units: Army['units'][number]['type'][], patch: Partial<Army> = {}): Army => ({
    ...createArmy('azul', 'azul', 'llanura-central', units),
    ...patch,
  });

  it('disperso recibe un 50 % menos de daño de artillería', () => {
    const artillery = blue(['artillery']);
    const vsArtillery =
      lossIn1Tick(artillery, red({ formation: 'dispersed' })) /
      lossIn1Tick(artillery, red({ formation: 'line' }));
    expect(vsArtillery).toBeCloseTo(0.8 * 0.5);
    const infantry = blue(['infantry']);
    const vsInfantry =
      lossIn1Tick(infantry, red({ formation: 'dispersed' })) /
      lossIn1Tick(infantry, red({ formation: 'line' }));
    expect(vsInfantry).toBeCloseTo(0.8);
  });

  it('defensa multiplica por 1,5 la bonificación de terreno del defensor', () => {
    const attacker = blue(['infantry']);
    // Bosque: bonificación 0,2 => 0,3. defensa (0,8) × 0,7 frente a mantener (1) × 0,8.
    const ratio =
      lossIn1Tick(attacker, red({ posture: 'defend' }), 'forest') /
      lossIn1Tick(attacker, red({ posture: 'hold' }), 'forest');
    expect(ratio).toBeCloseTo((0.8 * 0.7) / 0.8);
  });

  it('cuña hace un 20 % más de daño contra formación en línea', () => {
    const vsLine =
      lossIn1Tick(blue(['infantry'], { formation: 'wedge' }), red({ formation: 'line' })) /
      lossIn1Tick(blue(['infantry'], { formation: 'line' }), red({ formation: 'line' }));
    expect(vsLine).toBeCloseTo(1.3 * 1.2);
    const vsColumn =
      lossIn1Tick(blue(['infantry'], { formation: 'wedge' }), red({ formation: 'column' })) /
      lossIn1Tick(blue(['infantry'], { formation: 'line' }), red({ formation: 'column' }));
    expect(vsColumn).toBeCloseTo(1.3);
  });

  it('cuña recibe ×1,3 de daño de artillería', () => {
    const artillery = blue(['artillery']);
    const vsArtillery =
      lossIn1Tick(artillery, red({ formation: 'wedge' })) /
      lossIn1Tick(artillery, red({ formation: 'line' }));
    expect(vsArtillery).toBeCloseTo(1.2 * 1.3);
    const infantry = blue(['infantry']);
    const vsInfantry =
      lossIn1Tick(infantry, red({ formation: 'wedge' })) /
      lossIn1Tick(infantry, red({ formation: 'line' }));
    expect(vsInfantry).toBeCloseTo(1.2);
  });

  it('flanqueo hace ×1,35 contra atrincherados y ×1,3 contra postura de defensa', () => {
    const flankVsHold = (target: Army): number =>
      lossIn1Tick(blue(['infantry'], { posture: 'flank' }), target) /
      lossIn1Tick(blue(['infantry'], { posture: 'hold' }), target);
    expect(flankVsHold(red({ formation: 'entrenched', entrenchment: 1 }))).toBeCloseTo(1.15 * 1.35);
    expect(flankVsHold(red({ posture: 'defend' }))).toBeCloseTo(1.15 * 1.3);
    expect(flankVsHold(red({}))).toBeCloseTo(1.15);
  });

  it('defensa hace ×1,3 de daño contra postura de asalto', () => {
    const defendVsHold = (target: Army): number =>
      lossIn1Tick(blue(['infantry'], { posture: 'defend' }), target) /
      lossIn1Tick(blue(['infantry'], { posture: 'hold' }), target);
    expect(defendVsHold(red({ posture: 'assault' }))).toBeCloseTo(0.8 * 1.3);
    expect(defendVsHold(red({}))).toBeCloseTo(0.8);
  });

  it('asalto hace ×1,3 de daño contra postura de flanqueo', () => {
    const assaultVsHold = (target: Army): number =>
      lossIn1Tick(blue(['infantry'], { posture: 'assault' }), target) /
      lossIn1Tick(blue(['infantry'], { posture: 'hold' }), target);
    expect(assaultVsHold(red({ posture: 'flank' }))).toBeCloseTo(1.2 * 1.3);
    expect(assaultVsHold(red({}))).toBeCloseTo(1.2);
  });

  it('artillería hace ×1,5 contra atrincherados (solo la artillería)', () => {
    const entrenched = red({ formation: 'entrenched', entrenchment: 1 });
    const artillery = blue(['artillery']);
    expect(lossIn1Tick(artillery, entrenched) / lossIn1Tick(artillery, red({}))).toBeCloseTo(
      0.7 * 1.5,
    );
    const infantry = blue(['infantry']);
    expect(lossIn1Tick(infantry, entrenched) / lossIn1Tick(infantry, red({}))).toBeCloseTo(0.7);
  });

  it('artillería hace ×1,5 contra el defensor de una provincia con fortificación', () => {
    const fort = { fortification: 1 };
    const artillery = blue(['artillery']);
    expect(
      lossIn1Tick(artillery, red({}), 'plains', fort) / lossIn1Tick(artillery, red({})),
    ).toBeCloseTo(0.85 * 1.5);
    const infantry = blue(['infantry']);
    expect(
      lossIn1Tick(infantry, red({}), 'plains', fort) / lossIn1Tick(infantry, red({})),
    ).toBeCloseTo(0.85);
    // Las dos condiciones se multiplican.
    const dugIn = red({ formation: 'entrenched', entrenchment: 1 });
    expect(
      lossIn1Tick(artillery, dugIn, 'plains', fort) / lossIn1Tick(artillery, red({})),
    ).toBeCloseTo(0.7 * 0.85 * 1.5 * 1.5);
  });

  it('holderArmy.minUnitTypes: armas combinadas ×1,15 con al menos 2 tipos', () => {
    const mixed = blue(['infantry', 'armor']);
    const pure = blue(['infantry', 'infantry']);
    expect(effectMultiplier('damageDealt', { holder: mixed })).toBeCloseTo(1.15);
    expect(effectMultiplier('damageDealt', { holder: pure })).toBe(1);
    // En combate el daño de cada unidad se suma: juntas en un ejército mixto hacen ×1,15 de lo
    // que harían por separado.
    const separately =
      lossIn1Tick(blue(['infantry']), red({})) + lossIn1Tick(blue(['armor']), red({}));
    expect(lossIn1Tick(mixed, red({})) / separately).toBeCloseTo(1.15);
    expect(lossIn1Tick(pure, red({})) / (2 * lossIn1Tick(blue(['infantry']), red({})))).toBeCloseTo(
      1,
    );
  });

  it('holderArmy.hasUnitType: la artillería recibe ×0,5 si su ejército tiene infantería', () => {
    const artilleryLoss = (units: UnitType[]): number => {
      const state = battle([
        createArmy('azul', 'azul', 'llanura-central', ['infantry']),
        createArmy('rojo', 'rojo', 'llanura-central', units),
      ]);
      const before = armyOf(state, 'rojo').units[0]?.strength ?? 0;
      const after = armyOf(simulate(state, [], 1).state, 'rojo').units[0]?.strength ?? 0;
      return before - after;
    };
    // Mismo número de objetivos (2) en los dos casos; solo cambia la compañera de la artillería.
    expect(
      artilleryLoss(['artillery', 'infantry']) / artilleryLoss(['artillery', 'artillery']),
    ).toBeCloseTo(0.5);

    const gun = createArmy('g', 'rojo', 'x', ['artillery', 'infantry']);
    const [artillery, infantry] = gun.units;
    if (!artillery || !infantry) throw new Error('sin unidades');
    expect(effectMultiplier('damageTaken', { holder: gun, holderUnit: artillery })).toBe(0.5);
    expect(effectMultiplier('damageTaken', { holder: gun, holderUnit: infantry })).toBe(1);
    const alone = createArmy('s', 'rojo', 'x', ['artillery', 'armor']);
    expect(effectMultiplier('damageTaken', { holder: alone, holderUnit: alone.units[0] })).toBe(1);
  });

  it('los efectos se leen de SPECIAL_EFFECTS', () => {
    const holder = red({ formation: 'dispersed' });
    const gunner = blue(['artillery']);
    const unit = gunner.units[0];
    if (!unit) throw new Error('sin unidad');
    const enemy = { army: gunner, unit };
    expect(effectMultiplier('damageTaken', { holder, enemy })).toBe(0.5);
    expect(effectMultiplier('damageDealt', { holder, enemy })).toBe(1);
    // holder.unitType: solo cuenta si la unidad que dispara es artillería.
    const target = { army: red({ formation: 'entrenched' }), unit };
    expect(
      effectMultiplier('damageDealt', { holder: gunner, holderUnit: unit, enemy: target }),
    ).toBe(1.5);
    expect(effectMultiplier('damageDealt', { holder: gunner, enemy: target })).toBe(1);
  });
});

describe('fortuna de la batalla', () => {
  const PROVINCE = 'llanura-central';
  function start(seed: number): GameState {
    const state = createGame(TEST_SCENARIO, seed);
    state.armies = {
      azul: createArmy('azul', 'azul', PROVINCE, ['infantry', 'infantry', 'infantry']),
      rojo: createArmy('rojo', 'rojo', PROVINCE, ['infantry', 'infantry', 'infantry']),
    };
    return state;
  }
  function fortuneOf(state: GameState): Partial<Record<string, number>> | undefined {
    return state.provinces[PROVINCE]?.combat?.fortune;
  }

  it('se sortea una vez al empezar el combate y se mantiene hasta el final', () => {
    let state = simulate(start(42), [], 1).state;
    const fortune = fortuneOf(state);
    for (const side of ['azul', 'rojo']) {
      expect(fortune?.[side]).toBeGreaterThanOrEqual(RULES.battleFortune.min);
      expect(fortune?.[side]).toBeLessThanOrEqual(RULES.battleFortune.max);
    }
    for (let tick = 0; tick < 10; tick++) {
      state = simulate(state, [], 1).state;
      expect(fortuneOf(state)).toEqual(fortune);
    }
  });

  it('se borra cuando termina el combate', () => {
    const { state, events } = simulate(start(42), [], 200);
    expect(events.some((e) => e.type === 'combatEnded')).toBe(true);
    expect(state.provinces[PROVINCE]?.combat).toBeNull();
  });

  it('es determinista con la misma semilla', () => {
    expect(fortuneOf(simulate(start(7), [], 1).state)).toEqual(
      fortuneOf(simulate(start(7), [], 1).state),
    );
    expect(fortuneOf(simulate(start(7), [], 1).state)).not.toEqual(
      fortuneOf(simulate(start(8), [], 1).state),
    );
  });

  it('multiplica el daño de su bando', () => {
    const redLoss = (azul: number): number => {
      const state = start(42);
      const province = state.provinces[PROVINCE];
      if (province) province.combat = { fortune: { azul, rojo: 1 } };
      return 300 - totalStrength(armyOf(simulate(state, [], 1).state, 'rojo'));
    };
    expect(redLoss(1.1) / redLoss(0.9)).toBeCloseTo(1.1 / 0.9);
  });
});

describe('suministro', () => {
  it('se pierde al cortar la ruta a la capital', () => {
    const intact = simulate(newGame(), [], 30).state;
    expect(armyOf(intact, 'azul-2').supply).toBe(100);

    // llanura-norte solo conecta con la capital a través de puerto-norte.
    const cut = newGame();
    const port = cut.provinces['puerto-norte'];
    if (port) port.owner = 'rojo';
    const { state: end, events } = simulate(cut, [], 30);
    const army = armyOf(end, 'azul-2');

    expect(army.supply).toBe(0);
    expect(army.morale).toBeLessThan(100);
    expect(totalStrength(army)).toBeLessThan(totalStrength(armyOf(intact, 'azul-2')));
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'armyOutOfSupply', tick: 22, armyId: 'azul-2' }),
    );
  });
});

describe('conquista', () => {
  it('una provincia ocupada sin enemigos cambia de dueño tras captureTicks', () => {
    // Llega a llanura-central en el tick 23; la ocupación cuenta desde ese tick.
    const conquestTick = 23 + RULES.captureTicks - 1;
    const orders = [move('azul', 'azul-1', 'llanura-central')];

    const before = simulate(newGame(), orders, conquestTick - 1).state;
    expect(before.provinces['llanura-central']?.owner).toBeNull();

    const after = simulate(newGame(), orders, conquestTick);
    expect(after.state.provinces['llanura-central']?.owner).toBe('azul');
    expect(after.events).toContainEqual({
      type: 'provinceConquered',
      tick: conquestTick,
      provinceId: 'llanura-central',
      from: null,
      to: 'azul',
    });
  });
});

describe('validateOrder', () => {
  const state = newGame();

  it('acepta una orden válida', () => {
    expect(
      validateOrder(state, 'azul', { type: 'move', armyId: 'azul-1', to: 'capital-roja' }),
    ).toEqual({
      ok: true,
    });
  });

  it('rechaza órdenes sobre ejércitos ajenos', () => {
    expect(validateOrder(state, 'azul', { type: 'stop', armyId: 'rojo-1' }).ok).toBe(false);
  });

  it('rechaza destinos imposibles', () => {
    expect(validateOrder(state, 'azul', { type: 'move', armyId: 'azul-1', to: 'isla' }).ok).toBe(
      false,
    );
    expect(
      validateOrder(state, 'azul', { type: 'move', armyId: 'azul-1', to: 'atlantida' }).ok,
    ).toBe(false);
    expect(
      validateOrder(state, 'azul', { type: 'move', armyId: 'azul-1', to: 'constructor' }).ok,
    ).toBe(false);
    expect(
      validateOrder(state, 'azul', { type: 'move', armyId: 'azul-1', to: 'capital-azul' }).ok,
    ).toBe(false);
  });

  it('rechaza valores que no existen aunque lleguen por la red', () => {
    const order = JSON.parse(
      '{"type":"setFormation","armyId":"azul-1","formation":"tortuga"}',
    ) as Order;
    expect(validateOrder(state, 'azul', order).ok).toBe(false);
  });

  it('simulate descarta las órdenes inválidas con un evento', () => {
    const { state: end, events } = simulate(state, [move('azul', 'rojo-1', 'llanura-central')], 0);
    expect(armyOf(end, 'rojo-1').path).toEqual([]);
    expect(events[0]?.type).toBe('orderRejected');
  });
});

describe('viewFor', () => {
  it('oculta los ejércitos enemigos fuera del rango de visión', () => {
    const view = viewFor(newGame(), 'azul');
    expect(Object.keys(view.armies).sort()).toEqual([
      'azul-1',
      'azul-2',
      'azul-3',
      'azul-4', // guarnición de capital-azul-este
      'gris-1', // capital-gris, a 60 km de bosque-sur
      'negro-1', // capital-negra, a 100 km de capital-azul-este
      'rojo-2', // bosque-este, a 100 km de llanura-norte
      'rojo-3', // montes-sur, a 100 km de bosque-sur
      'verde-1', // aliado: visión compartida
    ]);
    // rojo-1 está en capital-roja, a 120 km de capital-azul-este: fuera de la visión.
    expect(view.nations['rojo']?.resources).toBeNull();
    expect(view.nations['azul']?.resources).not.toBeNull();
  });

  it('un ejército propio que avanza descubre lo que tiene cerca', () => {
    const state = simulate(newGame(), [move('azul', 'azul-1', 'llanura-central')], 23).state;
    expect(viewFor(state, 'azul').armies['rojo-1']).toBeDefined();
  });

  it('no revela la ruta de los ejércitos enemigos', () => {
    const state = simulate(newGame(), [move('rojo', 'rojo-2', 'capital-azul')], 0).state;
    expect(viewFor(state, 'azul').armies['rojo-2']?.full).toBeNull();
    expect(JSON.stringify(viewFor(state, 'azul').armies['rojo-2'])).not.toContain('"path"');
    expect(viewFor(state, 'rojo').armies['rojo-2']?.full?.path.length).toBeGreaterThan(0);
  });
});

describe('rendimiento', () => {
  it('1000 ticks del escenario en menos de 1 segundo', () => {
    const start = Date.now();
    simulate(newGame(), WAR_ORDERS, 1000);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
