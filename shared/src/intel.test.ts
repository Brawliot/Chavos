import { describe, expect, it } from 'vitest';
import { createArmy } from './armies';
import { INTEL, SPY_MISSIONS } from './data/intel';
import { createGame } from './game';
import { missionChances } from './intel';
import { validateOrder } from './orders';
import { relation } from './relations';
import { nextRandom } from './rng';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import type { GameState, NationOrder, Order, SpyMissionType } from './types';
import { viewFor } from './view';

// Escenario: rojo y verde tienen oficina de inteligencia de nivel 1; azul no.

function newGame(): GameState {
  return createGame(TEST_SCENARIO, 42);
}

function nation(state: GameState, id: string) {
  const found = state.nations[id];
  if (!found) throw new Error(id);
  return found;
}

function reason(state: GameState, { nationId, order }: { nationId: string; order: Order }) {
  const result = validateOrder(state, nationId, order);
  return result.ok ? 'ok' : result.reason;
}

const recon = (nationId: string, province: string): NationOrder => ({
  nationId,
  order: { type: 'queueAction', actionType: 'reconnaissance', data: { province } },
});

const spy = (
  nationId: string,
  mission: SpyMissionType,
  target: string,
  province?: string,
): NationOrder => ({
  nationId,
  order: {
    type: 'queueAction',
    actionType: 'spyMission',
    data: province ? { mission, target, province } : { mission, target },
  },
});

/**
 * Busca un estado del RNG con el que las dos tiradas de la misión (éxito y ser descubierto) den
 * el resultado pedido. El escenario no usa el RNG hasta que termina la misión.
 */
function withRolls(
  state: GameState,
  spyId: string,
  target: string,
  mission: SpyMissionType,
  succeed: boolean,
  caught: boolean,
): GameState {
  const chances = missionChances(state, spyId, target, mission);
  for (let candidate = 1; candidate < 100000; candidate++) {
    const probe: GameState = { ...state, rng: candidate };
    const success = nextRandom(probe) < chances.success;
    const detected = nextRandom(probe) < chances.detection;
    if (success === succeed && detected === caught) return { ...state, rng: candidate };
  }
  throw new Error('No hay semilla con esas tiradas');
}

/** Encola la misión, fija las tiradas y la deja terminar. */
function runMission(
  mission: SpyMissionType,
  succeed: boolean,
  caught: boolean,
  {
    spyId = 'azul',
    target = 'rojo',
    province,
  }: { spyId?: string; target?: string; province?: string } = {},
  setup: (state: GameState) => void = () => {},
) {
  const start = newGame();
  setup(start);
  const queued = simulate(start, [spy(spyId, mission, target, province)], 0);
  expect(queued.events.filter((e) => e.type === 'orderRejected')).toEqual([]);
  const rigged = withRolls(queued.state, spyId, target, mission, succeed, caught);
  return simulate(rigged, [], SPY_MISSIONS[mission].ticks);
}

describe('visión e información conocida', () => {
  it('lo último visto se recuerda con su tick, y se olvida al caducar', () => {
    const start = newGame();
    // Un explorador de azul en llanura-central ve capital-roja (100 km) y a rojo-1.
    start.armies['explorador'] = createArmy('explorador', 'azul', 'llanura-central', ['infantry']);
    const watching = simulate(start, [], 5).state;
    expect(viewFor(watching, 'azul').armies['rojo-1']?.visibility).toBe('visible');

    delete watching.armies['explorador'];
    const lost = simulate(watching, [], 1).state;
    const view = viewFor(lost, 'azul');
    expect(view.armies['rojo-1']).toMatchObject({
      visibility: 'lastKnown',
      seenAt: 5,
      size: 'small',
    });
    expect(view.provinces['capital-roja']).toMatchObject({ visibility: 'lastKnown', seenAt: 5 });
    expect(view.provinces['capital-roja']?.buildings).toEqual({
      barracks: 1,
      factory: 1,
      intelligenceOffice: 1,
    });
    expect(view.provinces['capital-roja']?.capture).toBeNull();

    const forgotten = viewFor(simulate(lost, [], INTEL.memoryTicks).state, 'azul');
    expect(forgotten.armies['rojo-1']).toBeUndefined();
    expect(forgotten.provinces['capital-roja']?.visibility).toBe('unknown');
    expect(forgotten.provinces['capital-roja']?.buildings).toBeNull();
  });

  it('un ejército visto que ya no está donde se le vio se olvida', () => {
    // rojo-2 sale de bosque-este (que azul sigue viendo desde llanura-norte) hacia capital-roja.
    const { state } = simulate(
      newGame(),
      [{ nationId: 'rojo', order: { type: 'move', armyId: 'rojo-2', to: 'capital-roja' } }],
      20,
    );
    expect(viewFor(state, 'azul').armies['rojo-2']).toBeUndefined();
    expect(nation(state, 'azul').intel.armies['rojo-2']).toBeUndefined();
  });

  it('los aliados comparten visión con detalle exacto; los propios llevan el estado completo', () => {
    const view = viewFor(newGame(), 'azul');
    expect(view.armies['verde-1']).toMatchObject({ visibility: 'visible', full: null });
    expect(view.armies['verde-1']?.detail?.units).toHaveLength(2);
    expect(view.armies['azul-1']?.visibility).toBe('own');
    expect(view.armies['azul-1']?.full?.supply).toBe(100);
  });
});

describe('precisión', () => {
  it('a simple vista solo tamaño aproximado y tipo predominante', () => {
    const view = viewFor(newGame(), 'azul');
    expect(view.armies['rojo-2']).toMatchObject({
      visibility: 'visible',
      size: 'small',
      mainType: 'armor',
      detail: null,
      full: null,
    });
  });

  it('el reconocimiento da el detalle durante un tiempo y luego vuelve a ser aproximado', () => {
    const { state, events } = simulate(
      newGame(),
      [recon('azul', 'bosque-este')],
      INTEL.reconnaissance.ticks,
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'intelReport',
        nationId: 'azul',
        kind: 'reconnaissance',
        success: true,
      }),
    );
    const detail = viewFor(state, 'azul').armies['rojo-2']?.detail;
    expect(detail?.units.map((u) => u.type)).toEqual(['armor', 'armor']);
    expect(detail).toMatchObject({ formation: 'line', posture: 'hold', morale: 100 });

    const expired = simulate(state, [], INTEL.reconnaissance.revealTicks).state;
    expect(viewFor(expired, 'azul').armies['rojo-2']?.detail).toBeNull();
  });

  it('el reconocimiento revela provincias fuera de la vista, dentro del alcance', () => {
    // capital-roja está a 120 km de capital-azul-este: fuera de la visión, dentro del alcance.
    const start = newGame();
    expect(viewFor(start, 'azul').provinces['capital-roja']?.visibility).toBe('unknown');
    const { state } = simulate(start, [recon('azul', 'capital-roja')], INTEL.reconnaissance.ticks);
    const view = viewFor(state, 'azul');
    expect(view.provinces['capital-roja']?.visibility).toBe('visible');
    expect(view.armies['rojo-1']?.detail?.units).toHaveLength(3);
  });

  it('rechaza reconocimientos sin sentido o fuera de alcance', () => {
    const state = newGame();
    expect(reason(state, recon('azul', 'capital-verde'))).toBe('Ya ves esa provincia con detalle');
    expect(reason(state, recon('azul', 'isla'))).toBe(
      'Demasiado lejos de territorio propio o aliado',
    );
    expect(reason(state, recon('azul', 'atlantida'))).toBe('Provincia desconocida');
  });
});

describe('misiones de espionaje', () => {
  it('stealIntel: con éxito se ve la matriz del objetivo durante un tiempo', () => {
    const { state, events } = runMission('stealIntel', true, false);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'intelReport', kind: 'stealIntel', success: true }),
    );
    expect(viewFor(state, 'azul').nations['rojo']?.indicators).toEqual(
      nation(state, 'rojo').indicators,
    );
    const report = nation(state, 'azul').intelReports[0];
    expect(report?.findings.indicators).toBeDefined();
    const later = simulate(state, [], SPY_MISSIONS.stealIntel.revealTicks ?? 0).state;
    expect(viewFor(later, 'azul').nations['rojo']?.indicators).toBeNull();

    const failed = runMission('stealIntel', false, false).state;
    expect(nation(failed, 'azul').intelReports[0]?.success).toBe(false);
    expect(viewFor(failed, 'azul').nations['rojo']?.indicators).toBeNull();
  });

  it('stealTech: con éxito obtiene una tecnología completa del objetivo', () => {
    // Rojo tiene Producción en cadena (sin requisitos); azul no.
    const stolen = runMission('stealTech', true, false).state;
    expect(nation(stolen, 'azul').techs).toEqual(['assemblyLine']);
    expect(nation(stolen, 'azul').intelReports[0]?.findings.tech).toBe('assemblyLine');
    const failed = runMission('stealTech', false, false).state;
    expect(nation(failed, 'azul').techs).toEqual([]);
  });

  it('stealTech se acepta sin mirar las tecnologías del objetivo; si no hay nada, lo informa', () => {
    // Verde no tiene tecnologías, pero azul no puede saberlo: la orden es válida.
    expect(viewFor(newGame(), 'azul').nations['verde']?.techs).toBeNull();
    expect(validateOrder(newGame(), 'azul', spy('azul', 'stealTech', 'verde').order)).toEqual({
      ok: true,
    });
    const done = runMission('stealTech', true, false, { target: 'verde' }).state;
    const report = nation(done, 'azul').intelReports[0];
    expect(report?.success).toBe(false);
    expect(report?.findings).toEqual({ nothingFound: true });
    expect(nation(done, 'azul').techs).toEqual([]);
  });

  it('sabotage: con éxito baja un nivel un edificio de la provincia', () => {
    const total = (state: GameState) =>
      Object.values(state.provinces['capital-roja']?.buildings ?? {}).reduce(
        (a, b) => a + (b ?? 0),
        0,
      );
    const done = runMission('sabotage', true, false, { province: 'capital-roja' }).state;
    expect(total(done)).toBe(2);
    expect(nation(done, 'azul').intelReports[0]?.findings.sabotaged).toBeDefined();
    const failed = runMission('sabotage', false, false, { province: 'capital-roja' }).state;
    expect(total(failed)).toBe(3);
    // Sin edificios en montes-sur: se acepta (no se ven) y el informe dice que no había nada.
    const empty = runMission('sabotage', true, false, { province: 'montes-sur' }).state;
    expect(nation(empty, 'azul').intelReports[0]?.findings).toEqual({ nothingFound: true });
    expect(reason(newGame(), spy('azul', 'sabotage', 'rojo', 'capital-verde'))).toBe(
      'La provincia no es del objetivo',
    );
  });

  it('intercept: con éxito se ven las propuestas del objetivo durante un tiempo', () => {
    const proposeArmistice = (state: GameState) => {
      const proposed = simulate(
        state,
        [
          {
            nationId: 'rojo',
            order: { type: 'proposeTreaty', treaty: 'armistice', target: 'verde' },
          },
        ],
        0,
      ).state;
      Object.assign(state, proposed);
    };
    const done = runMission('intercept', true, false, {}, proposeArmistice).state;
    const seen = Object.values(viewFor(done, 'azul').diplomacy.proposals).map((p) => p.from);
    expect(seen).toContain('rojo');
    const failed = runMission('intercept', false, false, {}, proposeArmistice).state;
    expect(Object.values(viewFor(failed, 'azul').diplomacy.proposals)).toEqual([]);
  });

  it('si te descubren: evento para el objetivo y reputación', () => {
    const { state, events } = runMission('stealIntel', false, true);
    expect(events).toContainEqual({
      type: 'spyDiscovered',
      tick: SPY_MISSIONS.stealIntel.ticks,
      spy: 'azul',
      target: 'rojo',
      mission: 'stealIntel',
    });
    // Reputación inicial 80 + recuperación durante la misión − penalización.
    expect(nation(state, 'azul').reputation).toBeLessThan(nation(state, 'rojo').reputation - 9);
    expect(relation(state, 'azul', 'rojo')).toBe('war');
  });

  it('espiar a un aliado y ser descubierto rompe la alianza y cancela sus propuestas', () => {
    const { state } = runMission('stealIntel', true, true, { target: 'verde' }, (s) => {
      s.diplomacy.proposals['p-x'] = {
        id: 'p-x',
        treaty: 'peace',
        from: 'verde',
        to: 'azul',
        expiresAt: 1000,
      };
    });
    expect(relation(state, 'azul', 'verde')).toBe('peace');
    expect(state.diplomacy.proposals['p-x']).toBeUndefined();
  });

  it('rechaza misiones inválidas', () => {
    const state = newGame();
    expect(reason(state, spy('azul', 'stealIntel', 'azul'))).toBe('No puedes espiarte a ti mismo');
    expect(reason(state, spy('azul', 'stealIntel', 'nadie'))).toBe('Nación desconocida');
    const unknown = JSON.parse(
      '{"type":"queueAction","actionType":"spyMission","data":{"mission":"bribe","target":"rojo"}}',
    ) as Order;
    expect(reason(state, { nationId: 'azul', order: unknown })).toBe('Misión desconocida');
  });
});

describe('oficina de inteligencia', () => {
  it('sube el éxito propio y baja el del enemigo (contraespionaje)', () => {
    const state = newGame();
    const base = SPY_MISSIONS.stealIntel;
    // Rojo tiene oficina de nivel 1: contra rojo, azul (sin oficina) tiene menos éxito.
    const againstRojo = missionChances(state, 'azul', 'rojo', 'stealIntel');
    const againstGris = missionChances(state, 'azul', 'gris', 'stealIntel');
    expect(againstGris.success).toBeCloseTo(base.baseSuccess);
    expect(againstRojo.success).toBeCloseTo(base.baseSuccess - 0.1);
    expect(againstRojo.detection).toBeCloseTo(base.baseDetection + 0.1);
    // Con una oficina de nivel 3, azul compensa y supera la defensa de rojo.
    const capital = state.provinces['capital-azul'];
    if (capital) capital.buildings.intelligenceOffice = 3;
    const withOffice = missionChances(state, 'azul', 'rojo', 'stealIntel');
    expect(withOffice.success).toBeCloseTo(base.baseSuccess + 0.3 - 0.1);
    expect(withOffice.detection).toBeCloseTo(base.baseDetection - 0.3 + 0.1);
  });

  it('solo una por nación y solo en una capital', () => {
    const build = (provinceId: string): NationOrder => ({
      nationId: 'azul',
      order: {
        type: 'queueAction',
        actionType: 'build',
        provinceId,
        data: { building: 'intelligenceOffice' },
      },
    });
    const state = newGame();
    expect(reason(state, build('puerto-norte'))).toBe('Solo se puede construir en una capital');
    const queued = simulate(state, [build('capital-azul')], 0).state;
    expect(reason(queued, build('capital-azul-este'))).toBe('Solo puede haber uno por nación');
    expect(reason(queued, build('capital-azul'))).toBe('ok'); // subir de nivel la misma
  });
});

describe('viewFor no filtra nada ajeno', () => {
  /** Recorre un valor y devuelve todas sus claves y valores primitivos. */
  function collect(value: unknown, keys: Set<string>, values: Set<string | number>): void {
    if (Array.isArray(value)) {
      for (const item of value) collect(item, keys, values);
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        keys.add(key);
        collect(item, keys, values);
      }
    } else if (typeof value === 'string' || typeof value === 'number') {
      values.add(value);
    }
  }

  it('ninguna nación ve datos privados de las demás, el RNG ni la fortuna', () => {
    const state = simulate(
      newGame(),
      [recon('azul', 'bosque-este'), spy('rojo', 'stealIntel', 'gris')],
      0,
    ).state;
    state.rng = 424242;
    state.nextId = 31337;
    // Un combate en llanura-central con fortunas reconocibles.
    state.armies['c1'] = createArmy('c1', 'azul', 'llanura-central', ['infantry']);
    state.armies['c2'] = createArmy('c2', 'rojo', 'llanura-central', ['infantry']);
    const plain = state.provinces['llanura-central'];
    if (plain) plain.combat = { fortune: { azul: 0.98765, rojo: 0.87654 } };
    // Propuesta privada entre verde y negro.
    state.diplomacy.proposals['p-hidden'] = {
      id: 'p-hidden',
      treaty: 'peace',
      from: 'verde',
      to: 'negro',
      expiresAt: 999,
    };

    // Valores únicos en lo privado de cada nación.
    const secrets = new Map<string, (string | number)[]>();
    Object.values(state.nations).forEach((n, i) => {
      const mark = 7000 + i + 0.4321;
      n.resources.money = mark;
      n.economy.income.food = mark + 0.1;
      n.indicators.matrix.military.supply = mark + 0.2;
      const day = n.history[0];
      if (day) day.relative = mark + 0.3;
      n.warStats.hpLost = mark + 0.4;
      n.baseline.production = mark + 0.5;
      n.aid.sent.push({ tick: 0, nationId: 'x', resources: { money: mark + 0.6 } });
      n.intel.armies['fantasma-' + n.id] = {
        tick: 0,
        owner: 'x',
        province: 'isla',
        size: 'small',
        mainType: 'infantry',
        detail: null,
      };
      n.intelReports.push({
        id: 'informe-' + n.id,
        kind: 'stealIntel',
        tick: 0,
        target: null,
        provinceId: null,
        success: false,
        discovered: false,
        expiresAt: null,
        findings: {},
      });
      const queueIds = [
        ...n.queues.research,
        ...n.queues.intel,
        ...Object.values(n.queues.provinces).flat(),
      ].flatMap((a) => (a ? [a.id] : []));
      secrets.set(n.id, [
        mark,
        mark + 0.1,
        mark + 0.2,
        mark + 0.3,
        mark + 0.4,
        mark + 0.5,
        mark + 0.6,
        'fantasma-' + n.id,
        'informe-' + n.id,
        ...queueIds,
        ...n.techs,
      ]);
    });

    for (const viewer of Object.keys(state.nations)) {
      const keys = new Set<string>();
      const values = new Set<string | number>();
      collect(viewFor(state, viewer), keys, values);
      // `intel` no se comprueba como clave: también es el nombre de la cola propia.
      for (const key of ['rng', 'fortune', 'nextId']) {
        expect(keys.has(key), viewer + ' ve la clave ' + key).toBe(false);
      }
      for (const forbidden of [424242, 31337, 0.98765, 0.87654]) {
        expect(values.has(forbidden), viewer + ' ve ' + forbidden).toBe(false);
      }
      for (const [owner, list] of secrets) {
        if (owner === viewer) continue;
        for (const secret of list) {
          expect(values.has(secret), viewer + ' ve ' + secret + ' de ' + owner).toBe(false);
        }
      }
      const proposals = Object.keys(viewFor(state, viewer).diplomacy.proposals);
      expect(proposals.includes('p-hidden')).toBe(viewer === 'verde' || viewer === 'negro');
    }
  });
});

describe('determinismo con inteligencia', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const orders = [
      recon('azul', 'bosque-este'),
      spy('azul', 'sabotage', 'rojo', 'capital-roja'),
      spy('rojo', 'stealIntel', 'azul'),
      spy('verde', 'intercept', 'negro'),
    ];
    const a = simulate(newGame(), orders, 120);
    const b = simulate(newGame(), orders, 120);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
