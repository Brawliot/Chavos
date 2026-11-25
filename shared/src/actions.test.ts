import { describe, expect, it } from 'vitest';
import { unmetRequirement } from './actions/queues';
import { RULES } from './data/rules';
import { createGame } from './game';
import { validateOrder } from './orders';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import type { GameState, NationOrder, Order, QueueActionOrder } from './types';
import { viewFor } from './view';

// El escenario ya trae a1 (azul, capital-azul), a2 (rojo, capital-roja) y a3 (investigación de
// rojo): las nuevas empiezan en a4.
// noop: cuesta 20 de dinero y tarda 3 ticks.

function newGame(): GameState {
  return createGame(TEST_SCENARIO, 42);
}

function noop(provinceId?: string): QueueActionOrder {
  return { type: 'queueAction', actionType: 'noop', provinceId, data: {} };
}

function queue(nationId: string, provinceId: string): NationOrder {
  return { nationId, order: noop(provinceId) };
}

function cancel(nationId: string, actionId: string): NationOrder {
  return { nationId, order: { type: 'cancelAction', actionId } };
}

function money(state: GameState, nationId: string): number {
  return state.nations[nationId]?.resources.money ?? NaN;
}

function provinceQueue(state: GameState, nationId: string, provinceId: string) {
  return state.nations[nationId]?.queues.provinces[provinceId];
}

describe('acciones con duración', () => {
  it('se paga al encolar, avanza cada tick y al terminar emite su evento', () => {
    const queued = simulate(newGame(), [queue('azul', 'puerto-norte')], 0).state;
    expect(money(queued, 'azul')).toBe(1000 - 20);
    expect(provinceQueue(queued, 'azul', 'puerto-norte')?.[0]).toMatchObject({
      id: 'a4',
      remainingTicks: 3,
      paid: { money: 20 },
    });

    expect(provinceQueue(simulate(queued, [], 2).state, 'azul', 'puerto-norte')?.[0]).toMatchObject(
      {
        remainingTicks: 1,
      },
    );

    const done = simulate(queued, [], 3);
    expect(provinceQueue(done.state, 'azul', 'puerto-norte')).toBeUndefined();
    expect(done.events).toContainEqual({
      type: 'actionCompleted',
      tick: 3,
      actionId: 'a4',
      nationId: 'azul',
      actionType: 'noop',
      provinceId: 'puerto-norte',
    });
  });

  it('solo avanza la primera de cada cola; la siguiente empieza al terminar', () => {
    const queued = simulate(
      newGame(),
      [queue('azul', 'puerto-norte'), queue('azul', 'puerto-norte')],
      0,
    ).state;

    const afterFirst = simulate(queued, [], 3).state;
    expect(provinceQueue(afterFirst, 'azul', 'puerto-norte')).toEqual([
      expect.objectContaining({ id: 'a5', remainingTicks: 3 }),
    ]);

    const { events } = simulate(queued, [], 6);
    const completed = events.filter(
      (e) => e.type === 'actionCompleted' && e.provinceId === 'puerto-norte',
    );
    expect(completed.map((e) => [e.tick, e.type === 'actionCompleted' && e.actionId])).toEqual([
      [3, 'a4'],
      [6, 'a5'],
    ]);
  });

  it('las colas de provincias distintas y la global avanzan en paralelo', () => {
    const state = simulate(newGame(), [queue('azul', 'puerto-norte')], 0).state;
    // Ningún tipo de prueba usa la cola global: se pone una acción a mano.
    state.nations['azul']?.queues.research.push({
      id: 'r1',
      nationId: 'azul',
      type: 'noop',
      provinceId: null,
      totalTicks: 3,
      remainingTicks: 3,
      paid: {},
      data: {},
    });
    const { events } = simulate(state, [], 3);
    const done = events
      .filter((e) => e.type === 'actionCompleted')
      .map((e) => e.type === 'actionCompleted' && e.actionId);
    expect(done.sort()).toEqual(['a1', 'a2', 'a4', 'r1']);
  });

  it('cancelar devuelve RULES.actionRefund de lo pagado, en curso o en espera', () => {
    const queued = simulate(
      newGame(),
      [queue('azul', 'puerto-norte'), queue('azul', 'puerto-norte')],
      1,
    ).state;
    const before = money(queued, 'azul');

    // En espera (a4): se devuelve la mitad y la primera sigue en curso.
    const waiting = simulate(queued, [cancel('azul', 'a5')], 0).state;
    expect(money(waiting, 'azul')).toBe(before + 20 * RULES.actionRefund);
    expect(provinceQueue(waiting, 'azul', 'puerto-norte')?.map((a) => a.id)).toEqual(['a4']);

    // En curso (a3): se devuelve la mitad y la siguiente pasa a ser la primera.
    const running = simulate(queued, [cancel('azul', 'a4')], 0).state;
    expect(money(running, 'azul')).toBe(before + 20 * RULES.actionRefund);
    expect(provinceQueue(running, 'azul', 'puerto-norte')).toEqual([
      expect.objectContaining({ id: 'a5', remainingTicks: 3 }),
    ]);

    // Las dos: la cola desaparece.
    const both = simulate(queued, [cancel('azul', 'a4'), cancel('azul', 'a5')], 0).state;
    expect(provinceQueue(both, 'azul', 'puerto-norte')).toBeUndefined();
  });

  it('si la provincia cambia de dueño su cola se pierde sin devolución', () => {
    const lose = (state: GameState): GameState => {
      const province = state.provinces['llanura-norte'];
      if (province) province.owner = 'rojo';
      return state;
    };
    const withAction = lose(simulate(newGame(), [queue('azul', 'llanura-norte')], 0).state);
    const without = lose(newGame());

    const { state, events } = simulate(withAction, [], 1);
    expect(provinceQueue(state, 'azul', 'llanura-norte')).toBeUndefined();
    expect(events).toContainEqual({
      type: 'actionsCancelled',
      tick: 1,
      nationId: 'azul',
      provinceId: 'llanura-norte',
      actionIds: ['a4'],
    });
    expect(money(state, 'azul')).toBeCloseTo(money(simulate(without, [], 1).state, 'azul') - 20);
  });
});

describe('órdenes de acciones rechazadas', () => {
  const reasonFor = (state: GameState, nationId: string, order: Order): string | undefined => {
    const result = validateOrder(state, nationId, order);
    return result.ok ? undefined : result.reason;
  };

  it('sin recursos suficientes', () => {
    const state = newGame();
    const nation = state.nations['azul'];
    if (nation) nation.resources.money = 19;
    expect(reasonFor(state, 'azul', noop('puerto-norte'))).toBe('Recursos insuficientes');
  });

  it('en una provincia ajena o inexistente, o sin provincia', () => {
    const state = newGame();
    expect(reasonFor(state, 'azul', noop('capital-roja'))).toBe('La provincia no es tuya');
    expect(reasonFor(state, 'azul', noop('atlantida'))).toBe('Provincia desconocida');
    expect(reasonFor(state, 'azul', noop('constructor'))).toBe('Provincia desconocida');
    expect(reasonFor(state, 'azul', noop())).toBe('Provincia desconocida');
  });

  it('con la cola llena', () => {
    const orders = Array.from({ length: RULES.actionQueueLimit + 1 }, () =>
      queue('azul', 'puerto-norte'),
    );
    const { state, events } = simulate(newGame(), orders, 0);
    expect(provinceQueue(state, 'azul', 'puerto-norte')).toHaveLength(RULES.actionQueueLimit);
    expect(events).toEqual([
      expect.objectContaining({ type: 'orderRejected', reason: 'La cola está llena' }),
    ]);
  });

  it('con un tipo inexistente o datos inválidos', () => {
    const state = newGame();
    const unknownType = JSON.parse(
      '{"type":"queueAction","actionType":"teleport","provinceId":"puerto-norte","data":{}}',
    ) as Order;
    expect(reasonFor(state, 'azul', unknownType)).toBe('Tipo de acción desconocido');
    const badData = JSON.parse(
      '{"type":"queueAction","actionType":"noop","provinceId":"puerto-norte","data":{"x":1}}',
    ) as Order;
    expect(reasonFor(state, 'azul', badData)).toBe('Esta acción no lleva datos');
  });

  it('cancelar una acción ajena o inexistente', () => {
    const state = newGame();
    expect(reasonFor(state, 'rojo', { type: 'cancelAction', actionId: 'a1' })).toBe(
      'Acción desconocida',
    );
    expect(reasonFor(state, 'azul', { type: 'cancelAction', actionId: 'a99' })).toBe(
      'Acción desconocida',
    );
  });

  it('los requisitos de terreno se comprueban con los datos del tipo', () => {
    const state = newGame();
    const plainsOnly = [{ type: 'provinceTerrain' as const, terrains: ['plains' as const] }];
    expect(unmetRequirement(state, 'azul', 'llanura-norte', plainsOnly)).toBeNull();
    expect(unmetRequirement(state, 'azul', 'capital-azul', plainsOnly)).toBe(
      'La provincia no tiene el terreno necesario',
    );
  });
});

describe('colas en viewFor', () => {
  it('una nación ve sus colas completas y nada de las ajenas', () => {
    const state = simulate(newGame(), [queue('rojo', 'costa-este')], 0).state;
    const view = viewFor(state, 'azul');
    expect(view.nations['azul']?.queues?.provinces['capital-azul']?.[0]?.id).toBe('a1');
    expect(view.nations['rojo']?.queues).toBeNull();
    expect(JSON.stringify(view)).not.toContain('"a4"');
  });
});

describe('determinismo con acciones', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const orders: NationOrder[] = [
      queue('azul', 'puerto-norte'),
      queue('azul', 'puerto-norte'),
      queue('rojo', 'costa-este'),
      cancel('azul', 'a5'),
    ];
    const a = simulate(newGame(), orders, 20);
    const b = simulate(newGame(), orders, 20);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
