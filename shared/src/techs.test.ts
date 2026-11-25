import { describe, expect, it } from 'vitest';
import { createArmy } from './armies';
import { BUILDINGS } from './data/buildings';
import { TECHS, type TechEffect } from './data/techs';
import { UNIT_TYPES } from './data/units';
import { provinceProduction } from './economy';
import { createGame } from './game';
import { validateOrder } from './orders';
import { armyUpkeep } from './rules/consumption';
import { armySpeed } from './rules/movement';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import { clearTechCache, unitCost, unitStats } from './techs';
import type { GameState, NationOrder, Order, TechId, UnitType } from './types';
import { viewFor } from './view';
import { totalStrength } from './world';

// Escenario: azul sin tecnologías; rojo con Producción en cadena e investigando Refinado.

function newGame(): GameState {
  return createGame(TEST_SCENARIO, 42);
}

function nation(state: GameState, id: string) {
  const found = state.nations[id];
  if (!found) throw new Error(id);
  return found;
}

function research(tech: TechId, nationId = 'azul'): NationOrder {
  return { nationId, order: { type: 'queueAction', actionType: 'research', data: { tech } } };
}

function recruit(unit: UnitType, nationId = 'azul', provinceId = 'capital-azul'): NationOrder {
  return {
    nationId,
    order: { type: 'queueAction', actionType: 'recruit', provinceId, data: { unit, count: 1 } },
  };
}

function reason(state: GameState, { nationId, order }: { nationId: string; order: Order }) {
  const result = validateOrder(state, nationId, order);
  return result.ok ? 'ok' : result.reason;
}

/** Añade un efecto a una tecnología durante `run` (para probar stats que el contenido no usa). */
function withEffect(tech: TechId, effect: TechEffect, run: () => void): void {
  TECHS[tech].effects.push(effect);
  clearTechCache();
  try {
    run();
  } finally {
    TECHS[tech].effects.pop();
    clearTechCache();
  }
}

describe('datos del árbol', () => {
  it('lo que exige tecnología coincide con los efectos unlock de esa tecnología', () => {
    for (const [unit, def] of Object.entries(UNIT_TYPES)) {
      if (def.requiresTech) {
        expect(TECHS[def.requiresTech].effects).toContainEqual({ type: 'unlockUnit', unit });
      }
    }
    for (const [building, def] of Object.entries(BUILDINGS)) {
      if (def.requiresTech) {
        expect(TECHS[def.requiresTech].effects).toContainEqual({
          type: 'unlockBuilding',
          building,
        });
      }
    }
    for (const tech of Object.values(TECHS)) {
      for (const effect of tech.effects) {
        if (effect.type === 'unlockUnit')
          expect(UNIT_TYPES[effect.unit].requiresTech).toBeDefined();
        if (effect.type === 'unlockBuilding') {
          expect(BUILDINGS[effect.building].requiresTech).toBeDefined();
        }
      }
    }
  });
});

describe('investigación', () => {
  it('se paga, tarda sus ticks y al terminar queda en la nación con su evento', () => {
    const start = newGame();
    const queued = simulate(start, [research('improvedArmor')], 0).state;
    expect(nation(queued, 'azul').resources.money).toBe(
      nation(start, 'azul').resources.money - (TECHS.improvedArmor.cost.money ?? 0),
    );
    const ticks = TECHS.improvedArmor.ticks;
    expect(nation(simulate(queued, [], ticks - 1).state, 'azul').techs).toEqual([]);
    const done = simulate(queued, [], ticks);
    expect(nation(done.state, 'azul').techs).toEqual(['improvedArmor']);
    expect(done.events).toContainEqual({
      type: 'techResearched',
      tick: ticks,
      nationId: 'azul',
      tech: 'improvedArmor',
    });
  });

  it('exige tener completadas las tecnologías previas', () => {
    const state = newGame();
    expect(reason(state, research('mediumTank'))).toBe('Hace falta investigar Blindaje mejorado');
    expect(reason(state, research('improvedFactories'))).toBe(
      'Hace falta investigar Producción en cadena',
    );
    expect(reason(state, research('improvedFactories', 'rojo'))).toBe('ok'); // rojo ya la tiene
    // En cola no basta: hay que haberla completado.
    const queued = simulate(state, [research('improvedArmor')], 0).state;
    expect(reason(queued, research('mediumTank'))).toBe('Hace falta investigar Blindaje mejorado');
  });

  it('no se repite una completada ni una que ya está en cola', () => {
    const { state, events } = simulate(
      newGame(),
      [research('fieldArtillery'), research('fieldArtillery')],
      0,
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: 'orderRejected',
        reason: 'Ya está en la cola de investigación',
      }),
    ]);
    const done = simulate(state, [], TECHS.fieldArtillery.ticks).state;
    expect(reason(done, research('fieldArtillery'))).toBe('Ya está investigada');
    expect(reason(newGame(), research('assemblyLine', 'rojo'))).toBe('Ya está investigada');
  });

  it('rechaza tecnologías desconocidas y la investigación en una provincia', () => {
    const state = newGame();
    const unknown = JSON.parse(
      '{"type":"queueAction","actionType":"research","data":{"tech":"fusion"}}',
    ) as Order;
    expect(reason(state, { nationId: 'azul', order: unknown })).toBe('Tecnología desconocida');
    const inProvince: Order = {
      type: 'queueAction',
      actionType: 'research',
      provinceId: 'capital-azul',
      data: { tech: 'refining' },
    };
    expect(reason(state, { nationId: 'azul', order: inProvince })).toBe(
      'Esta acción no se hace en una provincia',
    );
  });
});

describe('desbloqueo', () => {
  it('el blindado medio no se puede reclutar antes y sí después', () => {
    const start = newGame();
    expect(reason(start, recruit('mediumArmor'))).toBe('Hace falta investigar Blindado mejorado');

    const armorTicks = TECHS.improvedArmor.ticks;
    const afterArmor = simulate(start, [research('improvedArmor')], armorTicks).state;
    const afterMedium = simulate(afterArmor, [research('mediumTank')], TECHS.mediumTank.ticks);
    expect(nation(afterMedium.state, 'azul').techs).toEqual(['improvedArmor', 'mediumTank']);
    expect(reason(afterMedium.state, recruit('mediumArmor'))).toBe('ok');
  });
});

describe('stats efectivos', () => {
  it('unitStat de hp: no cambia el dato base y se aplica a las unidades nuevas y existentes', () => {
    expect(unitStats(['improvedArmor'], 'armor').hp).toBeCloseTo(165);
    expect(unitStats([], 'armor').hp).toBe(150);
    expect(UNIT_TYPES.armor.hp).toBe(150);
    expect(
      createArmy('x', 'azul', 'p', ['armor'], ['improvedArmor']).units[0]?.strength,
    ).toBeCloseTo(165);
    // azul-2 (2 blindados + 1 inf) sube el hp de sus blindados al completar la investigación.
    const done = simulate(newGame(), [research('improvedArmor')], TECHS.improvedArmor.ticks).state;
    const azul2 = done.armies['azul-2'];
    expect(azul2?.units.filter((u) => u.type === 'armor').map((u) => u.strength)).toEqual([
      expect.closeTo(165),
      expect.closeTo(165),
    ]);
  });

  it('unitStat de daño se aplica en combate', () => {
    const lossOfRed = (techs: TechId[]): number => {
      const state = newGame();
      nation(state, 'azul').techs = techs;
      const plain = state.provinces['llanura-central'];
      if (plain) plain.owner = null;
      state.armies = {
        azul: createArmy('azul', 'azul', 'llanura-central', ['artillery'], techs),
        rojo: createArmy('rojo', 'rojo', 'llanura-central', ['infantry']),
      };
      const rojo = simulate(state, [], 1).state.armies['rojo'];
      return 100 - (rojo ? totalStrength(rojo) : 0);
    };
    expect(unitStats(['fieldArtillery'], 'artillery').damage.unarmored).toBeCloseTo(5.5);
    expect(lossOfRed(['fieldArtillery']) / lossOfRed([])).toBeCloseTo(1.1);
  });

  it('unitStat de velocidad se aplica en el movimiento', () => {
    withEffect(
      'fieldArtillery',
      { type: 'unitStat', unit: 'infantry', stat: 'speed', multiplier: 1.5 },
      () => {
        const state = newGame();
        nation(state, 'azul').techs = ['fieldArtillery'];
        const azul1 = state.armies['azul-1'];
        if (!azul1) throw new Error('azul-1');
        expect(armySpeed(state, azul1, 'plains')).toBeCloseTo(6);
        // capital-azul -> llanura-central (90 km): 15 ticks a 6 km/tick en vez de 23.
        const moved = simulate(
          state,
          [{ nationId: 'azul', order: { type: 'move', armyId: 'azul-1', to: 'llanura-central' } }],
          15,
        ).state;
        expect(moved.armies['azul-1']?.province).toBe('llanura-central');
      },
    );
  });

  it('unitStat de consumo se aplica al mantenimiento', () => {
    withEffect(
      'fieldArtillery',
      { type: 'unitStat', unit: 'infantry', stat: 'upkeep', multiplier: 0.5 },
      () => {
        const state = newGame();
        const azul1 = state.armies['azul-1'];
        if (!azul1) throw new Error('azul-1');
        expect(armyUpkeep(['fieldArtillery'], azul1).food).toBeCloseTo(
          armyUpkeep([], azul1).food / 2,
        );

        state.armies = { 'azul-1': azul1 };
        const food = (techs: TechId[]): number => {
          const copy = structuredClone(state);
          nation(copy, 'azul').techs = techs;
          return nation(simulate(copy, [], 1).state, 'azul').economy.expenses.food;
        };
        // El cuartel de capital-azul gasta 1 de comida; el resto es de los 3 de infantería.
        expect(food(['fieldArtillery']) - 1).toBeCloseTo((food([]) - 1) / 2);
      },
    );
  });
});

describe('producción y coste', () => {
  it('production multiplica la producción del recurso', () => {
    const state = newGame();
    const port = state.provinces['puerto-norte'];
    if (!port) throw new Error('puerto-norte');
    const azul = nation(state, 'azul');
    const base = provinceProduction(port, azul);
    azul.techs = ['refining'];
    const refined = provinceProduction(port, azul);
    expect(refined.oil).toBeCloseTo(base.oil * 1.15);
    expect(refined.food).toBeCloseTo(base.food);
  });

  it('cost multiplica el coste de reclutar', () => {
    expect(unitCost(['assemblyLine'], 'infantry').money).toBeCloseTo(
      (UNIT_TYPES.infantry.cost.money ?? 0) * 0.9,
    );
    // Rojo tiene Producción en cadena: paga un 10 % menos al reclutar.
    const start = newGame();
    const queued = simulate(start, [recruit('infantry', 'rojo', 'capital-roja')], 0).state;
    expect(
      nation(start, 'rojo').resources.money - nation(queued, 'rojo').resources.money,
    ).toBeCloseTo((UNIT_TYPES.infantry.cost.money ?? 0) * 0.9);
  });
});

describe('viewFor con tecnología', () => {
  it('la nación ve sus tecnologías y su cola; de las demás, nada', () => {
    const state = simulate(newGame(), [research('fieldArtillery')], 0).state;
    const view = viewFor(state, 'azul');
    expect(view.nations['azul']?.techs).toEqual([]);
    expect(view.nations['azul']?.queues?.research[0]?.data).toEqual({ tech: 'fieldArtillery' });
    expect(view.nations['rojo']?.techs).toBeNull();
    expect(view.nations['rojo']?.queues).toBeNull();
    const json = JSON.stringify(view);
    expect(json).not.toContain('assemblyLine');
    expect(json).not.toContain('refining');
  });
});

describe('determinismo con tecnología', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const orders: NationOrder[] = [
      research('improvedArmor'),
      research('improvedFactories', 'rojo'),
      recruit('armor'),
      recruit('infantry', 'rojo', 'capital-roja'),
    ];
    const a = simulate(newGame(), orders, 150);
    const b = simulate(newGame(), orders, 150);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
