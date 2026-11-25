import { describe, expect, it } from 'vitest';
import { createArmy } from './armies';
import { BUILDINGS } from './data/buildings';
import { RULES, TERRAIN_PRODUCTION } from './data/rules';
import { UNIT_TYPES } from './data/units';
import { provinceProduction } from './economy';
import { createGame } from './game';
import { validateOrder } from './orders';
import { armyUpkeep } from './rules/consumption';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import type {
  Army,
  BuildingType,
  GameState,
  NationOrder,
  Order,
  Resource,
  UnitType,
} from './types';
import { viewFor } from './view';
import { totalStrength } from './world';

// Escenario: capital-azul (ciudad, 50 mil hab.) con cuartel y fábrica de nivel 1; azul-1 (3 inf)
// está allí. puerto-norte (costa, 30 mil) no tiene edificios.

function newGame(): GameState {
  return createGame(TEST_SCENARIO, 42);
}

function nation(state: GameState, id: string) {
  const found = state.nations[id];
  if (!found) throw new Error(id);
  return found;
}

function province(state: GameState, id: string) {
  const found = state.provinces[id];
  if (!found) throw new Error(id);
  return found;
}

function army(state: GameState, id: string): Army {
  const found = state.armies[id];
  if (!found) throw new Error(id);
  return found;
}

function build(provinceId: string, building: BuildingType, nationId = 'azul'): NationOrder {
  return {
    nationId,
    order: { type: 'queueAction', actionType: 'build', provinceId, data: { building } },
  };
}

function recruit(
  provinceId: string,
  unit: UnitType,
  count: number,
  nationId = 'azul',
): NationOrder {
  return {
    nationId,
    order: { type: 'queueAction', actionType: 'recruit', provinceId, data: { unit, count } },
  };
}

function reason(state: GameState, { nationId, order }: { nationId: string; order: Order }) {
  const result = validateOrder(state, nationId, order);
  return result.ok ? 'ok' : result.reason;
}

describe('producción', () => {
  it('depende del terreno y la población', () => {
    const state = newGame();
    const port = provinceProduction(province(state, 'puerto-norte'), nation(state, 'azul'));
    expect(port.food).toBeCloseTo(30 * (TERRAIN_PRODUCTION.coast.food ?? 0));
    expect(port.oil).toBeCloseTo(30 * (TERRAIN_PRODUCTION.coast.oil ?? 0));
    expect(port.steel).toBe(0);
    expect(port.manpower).toBeCloseTo(30 * RULES.manpowerPerThousandPopulation);

    const mountain = provinceProduction(province(state, 'montes-sur'), nation(state, 'rojo'));
    expect(mountain.steel).toBeCloseTo(10 * (TERRAIN_PRODUCTION.mountain.steel ?? 0));
    expect(mountain.food).toBe(0);
  });

  it('la fábrica añade su producción', () => {
    const state = newGame();
    const capital = province(state, 'capital-azul');
    const withFactory = provinceProduction(capital, nation(state, 'azul'));
    capital.buildings = {};
    const without = provinceProduction(capital, nation(state, 'azul'));
    const factory = BUILDINGS.factory.levels[0]?.production ?? {};
    expect(withFactory.money - without.money).toBeCloseTo(factory.money ?? 0);
    expect(withFactory.steel - without.steel).toBeCloseTo(factory.steel ?? 0);
  });

  it('cada tick se suma a la nación y queda en el balance', () => {
    const state = newGame();
    state.armies = {};
    const before = nation(state, 'azul').resources.money;
    const expected = Object.values(state.provinces)
      .filter((p) => p.owner === 'azul')
      .map((p) => provinceProduction(p, nation(state, 'azul')).money)
      .reduce((a, b) => a + b, 0);
    const economy = nation(simulate(state, [], 1).state, 'azul').economy;
    expect(economy.income.money).toBeCloseTo(expected);
    // Gastos: mantenimiento de fábrica (1) y cuartel (1).
    expect(economy.expenses.money).toBeCloseTo(2);
    expect(economy.balance.money).toBeCloseTo(expected - 2);
    expect(nation(simulate(state, [], 1).state, 'azul').resources.money).toBeCloseTo(
      before + expected - 2,
    );
  });
});

describe('construcción', () => {
  it('construye un edificio nuevo y lo sube de nivel, con el coste de cada nivel', () => {
    const levels = BUILDINGS.barracks.levels;
    const queued = simulate(
      newGame(),
      [build('puerto-norte', 'barracks'), build('puerto-norte', 'barracks')],
      0,
    );
    const queue = nation(queued.state, 'azul').queues.provinces['puerto-norte'] ?? [];
    expect(queue.map((a) => [a.totalTicks, a.paid])).toEqual([
      [levels[0]?.ticks, levels[0]?.cost],
      [levels[1]?.ticks, levels[1]?.cost],
    ]);

    const first = levels[0]?.ticks ?? 0;
    const second = first + (levels[1]?.ticks ?? 0);
    expect(
      province(simulate(queued.state, [], first - 1).state, 'puerto-norte').buildings.barracks,
    ).toBeUndefined();
    const built = simulate(queued.state, [], second);
    expect(province(built.state, 'puerto-norte').buildings.barracks).toBe(2);
    expect(built.events).toContainEqual({
      type: 'buildingCompleted',
      tick: first,
      nationId: 'azul',
      provinceId: 'puerto-norte',
      building: 'barracks',
      level: 1,
    });
  });

  it('no pasa del nivel máximo contando lo que ya está en cola', () => {
    const { state, events } = simulate(
      newGame(),
      [
        build('capital-azul', 'factory'),
        build('capital-azul', 'factory'),
        build('capital-azul', 'factory'),
      ],
      0,
    );
    expect(nation(state, 'azul').queues.provinces['capital-azul']).toHaveLength(3); // noop + nivel 2 y 3
    expect(events).toEqual([
      expect.objectContaining({
        type: 'orderRejected',
        reason: 'El edificio ya está (o estará) al nivel máximo',
      }),
    ]);
  });

  it('rechaza edificios desconocidos y provincias ajenas', () => {
    const state = newGame();
    const unknown = JSON.parse(
      '{"type":"queueAction","actionType":"build","provinceId":"capital-azul","data":{"building":"casino"}}',
    ) as Order;
    expect(reason(state, { nationId: 'azul', order: unknown })).toBe('Edificio desconocido');
    expect(reason(state, build('capital-roja', 'factory'))).toBe('La provincia no es tuya');
  });

  it('el requisito building: reclutar exige un cuartel en la provincia', () => {
    const state = newGame();
    expect(reason(state, recruit('puerto-norte', 'infantry', 1))).toBe(
      'Hace falta Cuartel de nivel 1',
    );
    const ticks = BUILDINGS.barracks.levels[0]?.ticks ?? 0;
    const withBarracks = simulate(state, [build('puerto-norte', 'barracks')], ticks).state;
    expect(reason(withBarracks, recruit('puerto-norte', 'infantry', 1))).toBe('ok');
  });
});

describe('reclutamiento', () => {
  const infantryTicks = UNIT_TYPES.infantry.recruitTicks;

  it('cobra el coste de las unidades y se une a un ejército propio de la provincia', () => {
    const start = newGame();
    const queued = simulate(start, [recruit('capital-azul', 'infantry', 2)], 0).state;
    expect(nation(queued, 'azul').resources.money).toBe(
      nation(start, 'azul').resources.money - 2 * (UNIT_TYPES.infantry.cost.money ?? 0),
    );
    // La cola de capital-azul ya tiene el noop del escenario (3 ticks) delante.
    const { state, events } = simulate(queued, [], 3 + infantryTicks);
    expect(army(state, 'azul-1').units).toHaveLength(5);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'unitsRecruited',
        armyId: 'azul-1',
        unit: 'infantry',
        count: 2,
      }),
    );
  });

  it('crea un ejército nuevo si no hay ninguno propio en la provincia', () => {
    const start = newGame();
    delete start.armies['azul-1'];
    const { state, events } = simulate(
      start,
      [recruit('capital-azul', 'armor', 1)],
      3 + UNIT_TYPES.armor.recruitTicks,
    );
    const recruited = events.find((e) => e.type === 'unitsRecruited');
    if (recruited?.type !== 'unitsRecruited') throw new Error('No se reclutó');
    const created = army(state, recruited.armyId);
    expect(created.province).toBe('capital-azul');
    expect(created.units).toEqual([{ type: 'armor', strength: UNIT_TYPES.armor.hp }]);
  });

  it('el cuartel de más nivel recluta más rápido', () => {
    const start = newGame();
    province(start, 'capital-azul').buildings.barracks = 3;
    const queued = simulate(start, [recruit('capital-azul', 'infantry', 1)], 0).state;
    const action = nation(queued, 'azul').queues.provinces['capital-azul']?.[1];
    const multiplier = BUILDINGS.barracks.levels[2]?.recruitTimeMultiplier ?? 1;
    expect(action?.totalTicks).toBe(Math.round(infantryTicks * multiplier));
  });

  it('no se une a un ejército en retirada', () => {
    const start = newGame();
    const azul1 = army(start, 'azul-1');
    azul1.retreat = { ticks: 0 };
    azul1.path = ['puerto-norte']; // 120 km: sigue en la provincia cuando terminan los reclutas
    const { state } = simulate(start, [recruit('capital-azul', 'infantry', 1)], 3 + infantryTicks);
    expect(army(state, 'azul-1').units).toHaveLength(3);
    expect(Object.values(state.armies).some((a) => a.id.startsWith('army-'))).toBe(true);
  });

  it('no se une a un ejército en combate: crea uno nuevo', () => {
    const start = simulate(newGame(), [recruit('capital-azul', 'infantry', 1)], 0).state;
    const queue = nation(start, 'azul').queues.provinces['capital-azul'] ?? [];
    queue.shift(); // quita el noop del escenario
    const action = queue[0];
    if (action) action.remainingTicks = 1;
    start.armies['invasor'] = createArmy('invasor', 'rojo', 'capital-azul', ['armor', 'armor']);
    const { state } = simulate(start, [], 1);
    expect(province(state, 'capital-azul').combat).not.toBeNull();
    expect(army(state, 'azul-1').units).toHaveLength(3);
    expect(Object.values(state.armies).some((a) => a.id.startsWith('army-'))).toBe(true);
  });

  it('valida el tipo y el número de unidades', () => {
    const state = newGame();
    const badUnit = JSON.parse(
      '{"type":"queueAction","actionType":"recruit","provinceId":"capital-azul","data":{"unit":"dragon","count":1}}',
    ) as Order;
    expect(reason(state, { nationId: 'azul', order: badUnit })).toBe('Tipo de unidad desconocido');
    expect(reason(state, recruit('capital-azul', 'infantry', 0))).toContain('Se pueden reclutar');
    expect(reason(state, recruit('capital-azul', 'infantry', RULES.maxRecruitBatch + 1))).toContain(
      'Se pueden reclutar',
    );
  });
});

describe('mantenimiento y escasez', () => {
  /** Azul sin producción (población 0, sin edificios) y sin el recurso indicado. */
  function without(resource: Resource): GameState {
    const state = newGame();
    for (const p of Object.values(state.provinces)) {
      if (p.owner === 'azul') {
        p.population = 0;
        p.buildings = {};
      }
    }
    nation(state, 'azul').resources[resource] = 0;
    return state;
  }

  it('los ejércitos pagan el mantenimiento de sus unidades', () => {
    const state = newGame();
    state.armies = { 'azul-1': army(state, 'azul-1') };
    const expenses = nation(simulate(state, [], 1).state, 'azul').economy.expenses;
    const upkeep = armyUpkeep([], army(state, 'azul-1'));
    expect(expenses.food).toBeCloseTo(upkeep.food + 1); // + cuartel
    expect(expenses.manpower).toBeCloseTo(upkeep.manpower);
  });

  // Quién necesita cada recurso: azul-1 (3 inf), azul-2 (2 blindados + inf), azul-3 (art + inf).
  const affected: Record<Resource, string[]> = {
    money: ['azul-1', 'azul-2', 'azul-3'],
    food: ['azul-1', 'azul-2', 'azul-3'],
    manpower: ['azul-1', 'azul-2', 'azul-3'],
    oil: ['azul-2'],
    steel: ['azul-3'],
  };
  for (const [resource, armies] of Object.entries(affected) as [Resource, string[]][]) {
    it(`sin ${resource} pierden suministro los ejércitos que lo consumen`, () => {
      const { state } = simulate(without(resource), [], 1);
      expect(nation(state, 'azul').resources[resource]).toBe(0); // nunca negativo
      for (const id of ['azul-1', 'azul-2', 'azul-3']) {
        const expected = armies.includes(id) ? 100 - RULES.shortageSupplyLossPerTick : 100;
        expect(army(state, id).supply).toBe(expected);
      }
    });
  }

  it('sin el recurso de su mantenimiento un edificio deja de producir', () => {
    const state = newGame();
    const azul = nation(state, 'azul');
    const capital = province(state, 'capital-azul');
    const factory = BUILDINGS.factory.levels[0];
    const active = provinceProduction(capital, azul).steel;
    azul.resources.money = 0; // la fábrica se mantiene con dinero
    expect(provinceProduction(capital, azul).steel).toBeCloseTo(
      active - (factory?.production?.steel ?? 0),
    );
  });

  it('sin mano de obra no se puede reclutar', () => {
    const state = newGame();
    nation(state, 'azul').resources.manpower = 0;
    expect(reason(state, recruit('capital-azul', 'infantry', 1))).toBe('Recursos insuficientes');
  });
});

describe('fortificación', () => {
  /** Daño que recibe el defensor rojo en un tick en una llanura suya con fortificación `level`. */
  function defenderLoss(level: number): number {
    const state = newGame();
    const plain = province(state, 'llanura-central');
    plain.owner = 'rojo';
    plain.buildings = level > 0 ? { fortification: level } : {};
    state.armies = {
      azul: createArmy('azul', 'azul', 'llanura-central', ['infantry', 'infantry']),
      rojo: createArmy('rojo', 'rojo', 'llanura-central', ['infantry', 'infantry']),
    };
    return 200 - totalStrength(army(simulate(state, [], 1).state, 'rojo'));
  }

  it('reduce el daño que recibe el defensor según su nivel', () => {
    const base = defenderLoss(0);
    BUILDINGS.fortification.levels.forEach((level, index) => {
      expect(defenderLoss(index + 1) / base).toBeCloseTo(level.defenderDamageTaken ?? 1);
    });
  });

  it('no protege al atacante', () => {
    const attackerLoss = (fortified: boolean): number => {
      const state = newGame();
      const plain = province(state, 'llanura-central');
      plain.owner = 'rojo';
      plain.buildings = fortified ? { fortification: 3 } : {};
      state.armies = {
        azul: createArmy('azul', 'azul', 'llanura-central', ['infantry', 'infantry']),
        rojo: createArmy('rojo', 'rojo', 'llanura-central', ['infantry', 'infantry']),
      };
      return 200 - totalStrength(army(simulate(state, [], 1).state, 'azul'));
    };
    expect(attackerLoss(true)).toBeCloseTo(attackerLoss(false));
  });
});

describe('depósito', () => {
  it('es fuente de suministro además de la capital', () => {
    // llanura-norte solo conecta con la capital por puerto-norte: si se pierde, azul-2 queda aislado.
    const cut = (depot: boolean): GameState => {
      const state = newGame();
      province(state, 'puerto-norte').owner = 'rojo';
      if (depot) {
        province(state, 'llanura-norte').buildings = { depot: 1 };
        province(state, 'llanura-norte').depot = { reserve: 300, connected: false };
      }
      return state;
    };
    expect(army(simulate(cut(false), [], 10).state, 'azul-2').supply).toBeLessThan(100);
    expect(army(simulate(cut(true), [], 10).state, 'azul-2').supply).toBe(100);
  });
});

describe('mergeArmies y splitArmy', () => {
  function twoArmies(): GameState {
    const state = newGame();
    state.armies['a'] = {
      ...createArmy('a', 'azul', 'capital-azul', ['infantry', 'infantry']),
      morale: 80,
      formation: 'dispersed',
      posture: 'defend',
    };
    state.armies['b'] = {
      ...createArmy('b', 'azul', 'capital-azul', ['armor']),
      morale: 50,
      supply: 40,
    };
    return state;
  }
  const merge = (armyId: string, otherArmyId: string): NationOrder => ({
    nationId: 'azul',
    order: { type: 'mergeArmies', armyId, otherArmyId },
  });
  const split = (armyId: string, unitIndexes: number[]): NationOrder => ({
    nationId: 'azul',
    order: { type: 'splitArmy', armyId, unitIndexes },
  });

  it('merge: media ponderada por fuerza; formación y postura del que recibe', () => {
    const { state } = simulate(twoArmies(), [merge('a', 'b')], 0);
    const merged = army(state, 'a');
    expect(state.armies['b']).toBeUndefined();
    expect(merged.units.map((u) => u.type)).toEqual(['infantry', 'infantry', 'armor']);
    expect(merged.morale).toBeCloseTo((80 * 200 + 50 * 150) / 350);
    expect(merged.supply).toBeCloseTo((100 * 200 + 40 * 150) / 350);
    expect([merged.formation, merged.posture]).toEqual(['dispersed', 'defend']);
  });

  it('merge inválido: otra provincia, ajeno, consigo mismo, en retirada o en combate', () => {
    const state = twoArmies();
    expect(reason(state, merge('a', 'azul-2'))).toBe(
      'Los ejércitos no están en la misma provincia',
    );
    expect(reason(state, merge('a', 'rojo-1'))).toBe('El otro ejército no es tuyo');
    expect(reason(state, merge('a', 'a'))).toBe('No puedes unir un ejército consigo mismo');
    army(state, 'b').retreat = { ticks: 0 };
    expect(reason(state, merge('a', 'b'))).toBe('El otro ejército está en retirada');
    army(state, 'b').retreat = null;
    province(state, 'capital-azul').combat = { fortune: {} };
    expect(reason(state, merge('a', 'b'))).toBe('No se puede con combate en la provincia');
  });

  it('split: las unidades elegidas pasan a un ejército nuevo igual en lo demás', () => {
    const start = newGame();
    const azul1 = army(start, 'azul-1');
    Object.assign(azul1, { morale: 70, supply: 60, formation: 'wedge', posture: 'assault' });
    const { state } = simulate(start, [split('azul-1', [0, 2])], 0);
    const created = Object.values(state.armies).find((a) => a.id.startsWith('army-'));
    expect(army(state, 'azul-1').units).toHaveLength(1);
    expect(created).toMatchObject({
      owner: 'azul',
      province: 'capital-azul',
      morale: 70,
      supply: 60,
      formation: 'wedge',
      posture: 'assault',
    });
    expect(created?.units).toHaveLength(2);
  });

  it('split inválido: vacío, fuera de rango, repetido, todas las unidades o en combate', () => {
    const state = newGame();
    expect(reason(state, split('azul-1', []))).toBe('Sin unidades');
    expect(reason(state, split('azul-1', [3]))).toBe('Unidades inválidas');
    expect(reason(state, split('azul-1', [0, 0]))).toBe('Unidades inválidas');
    expect(reason(state, split('azul-1', [0, 1, 2]))).toBe('Debe quedar alguna unidad');
    // Un ejército ajeno da el mismo error que uno que no existe.
    expect(reason(state, split('rojo-1', [0]))).toBe('Ejército desconocido');
    province(state, 'capital-azul').combat = { fortune: {} };
    expect(reason(state, split('azul-1', [0]))).toBe('No se puede con combate en la provincia');
  });
});

describe('viewFor con economía', () => {
  it('muestra recursos y balance propios, no los ajenos', () => {
    const state = simulate(newGame(), [], 1).state;
    const view = viewFor(state, 'azul');
    expect(view.nations['azul']?.economy).toEqual(nation(state, 'azul').economy);
    expect(view.nations['azul']?.resources).toEqual(nation(state, 'azul').resources);
    expect(view.nations['rojo']?.economy).toBeNull();
    expect(view.nations['rojo']?.resources).toBeNull();
  });

  it('muestra los edificios ajenos solo en provincias a la vista', () => {
    const start = newGame();
    expect(viewFor(start, 'azul').provinces['capital-roja']?.buildings).toBeNull();
    expect(viewFor(start, 'azul').provinces['capital-azul']?.buildings).toEqual({
      barracks: 1,
      factory: 1,
    });
    // azul-1 llega a llanura-central (tick 23) y ve capital-roja.
    const moved = simulate(
      start,
      [{ nationId: 'azul', order: { type: 'move', armyId: 'azul-1', to: 'llanura-central' } }],
      23,
    ).state;
    expect(viewFor(moved, 'azul').provinces['capital-roja']?.buildings).toEqual({
      barracks: 1,
      factory: 1,
      intelligenceOffice: 1,
    });
  });
});

describe('determinismo con economía', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const orders: NationOrder[] = [
      build('puerto-norte', 'factory'),
      recruit('capital-azul', 'infantry', 3),
      recruit('capital-roja', 'armor', 2, 'rojo'),
      build('capital-roja', 'fortification', 'rojo'),
      { nationId: 'azul', order: { type: 'splitArmy', armyId: 'azul-1', unitIndexes: [0] } },
    ];
    const a = simulate(newGame(), orders, 200);
    const b = simulate(newGame(), orders, 200);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
