import { describe, expect, it } from 'vitest';
import { createArmy } from './armies';
import { RULES } from './data/rules';
import { SUPPLY } from './data/supply';
import { createGame } from './game';
import { validateOrder } from './orders';
import { setRelation } from './relations';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import { computeSupply, supplyNetworkOf } from './supply';
import type { GameState, NationOrder, Province, UnitType } from './types';
import { viewFor } from './view';

// Escenario: azul llega a llanura-norte solo por puerto-norte (coste 1,73 desde capital-azul).
// Rojo tiene un depósito lleno en bosque-este y puertos en costa-este y en la isla.

function newGame(): GameState {
  const state = createGame(TEST_SCENARIO, 42);
  return state;
}

function province(state: GameState, id: string): Province {
  const found = state.provinces[id];
  if (!found) throw new Error(id);
  return found;
}

const infantry = (count: number): UnitType[] => Array.from({ length: count }, () => 'infantry');

function target(state: GameState, armyId: string): number {
  return computeSupply(state).armies[armyId]?.target ?? 0;
}

/** Azul sin puerto-norte: llanura-norte (con azul-2) queda aislada de toda capital. */
function cutNorth(state: GameState): GameState {
  province(state, 'puerto-norte').owner = 'rojo';
  return state;
}

describe('distancia y cuello de botella', () => {
  it('el coste de la ruta reduce el suministro por encima de fullSupplyCost', () => {
    const state = newGame();
    province(state, 'puerto-norte').infrastructure = 0;
    province(state, 'llanura-norte').infrastructure = 0;
    // capital-azul → puerto-norte: 1,2 × 1 (costa) × 1,5 (infra 0) = 1,8
    // puerto-norte → llanura-norte: 1,1 × 1 (llanura) × 1,5 = 1,65. Total 3,45.
    const supply = computeSupply(state).armies['azul-2'];
    expect(supply?.cost).toBeCloseTo(3.45);
    expect(supply?.path).toEqual(['capital-azul', 'puerto-norte', 'llanura-norte']);
    expect(supply?.distanceFactor).toBeCloseTo(
      1 - (3.45 - SUPPLY.fullSupplyCost) * SUPPLY.lossPerCost,
    );
    expect(supply?.target).toBeCloseTo(95.5);
  });

  it('la capacidad mínima de la ruta limita lo que llega', () => {
    const state = newGame();
    province(state, 'puerto-norte').infrastructure = 0; // capacidad 5 × 1 (costa)
    state.armies['azul-2'] = createArmy('azul-2', 'azul', 'llanura-norte', infantry(8));
    const supply = computeSupply(state).armies['azul-2'];
    expect(supply?.bottleneck).toMatchObject({ key: 'puerto-norte', capacity: 5, load: 8 });
    expect(supply?.capacityFactor).toBeCloseTo(5 / 8);
  });

  it('el suministro tiende al nivel entregable en lugar de subir o bajar 5 fijos', () => {
    const state = newGame();
    province(state, 'puerto-norte').infrastructure = 0;
    state.armies['azul-2'] = createArmy('azul-2', 'azul', 'llanura-norte', infantry(8));
    const goal = target(state, 'azul-2');
    const after1 = simulate(state, [], 1).state.armies['azul-2']?.supply ?? 0;
    expect(after1).toBeCloseTo(100 + (goal - 100) * SUPPLY.approachRate);
    const later = simulate(state, [], 40).state.armies['azul-2']?.supply ?? 0;
    expect(later).toBeCloseTo(goal, 0);
  });
});

describe('cortes y combate', () => {
  it('una provincia enemiga corta la ruta', () => {
    const state = cutNorth(newGame());
    expect(computeSupply(state).armies['azul-2']).toBeUndefined();
    const end = simulate(state, [], 30).state;
    expect(end.armies['azul-2']?.supply).toBe(0);
  });

  it('una provincia con combate o con un ejército enemigo reduce mucho su capacidad', () => {
    const state = newGame();
    state.armies['azul-2'] = createArmy('azul-2', 'azul', 'llanura-norte', infantry(8));
    expect(target(state, 'azul-2')).toBe(100);
    // Un ejército rojo entra en puerto-norte (capacidad 20 → 5).
    state.armies['intruso'] = createArmy('intruso', 'rojo', 'puerto-norte', ['infantry']);
    expect(supplyNetworkOf(state, 'azul').capacity['puerto-norte']).toBe(
      20 * SUPPLY.contestedCapacityMultiplier,
    );
    expect(target(state, 'azul-2')).toBeCloseTo((100 * 5) / 8);
  });
});

describe('rutas marítimas', () => {
  it('abastecen la isla y dejan de hacerlo si se pierde un puerto', () => {
    const state = newGame();
    state.armies['isleños'] = createArmy('isleños', 'rojo', 'isla', infantry(2));
    const supply = computeSupply(state).armies['isleños'];
    expect(supply?.path.slice(-2)).toEqual(['costa-este', 'isla']);
    expect(supply?.target).toBe(100);

    const noPort = structuredClone(state);
    delete province(noPort, 'costa-este').buildings.port;
    expect(computeSupply(noPort).armies['isleños']).toBeUndefined();

    const lost = structuredClone(state);
    province(lost, 'costa-este').owner = 'azul';
    expect(computeSupply(lost).armies['isleños']).toBeUndefined();
  });

  it('tienen menos capacidad que la tierra: el puerto marca el cuello de botella', () => {
    const state = newGame();
    state.armies['isleños'] = createArmy('isleños', 'rojo', 'isla', infantry(8));
    const supply = computeSupply(state).armies['isleños'];
    expect(supply?.bottleneck).toMatchObject({ key: 'sea:costa-este|isla', capacity: 4, load: 8 });
    expect(supply?.target).toBeCloseTo(50);
  });

  it('el puerto solo se construye donde hay rutas marítimas', () => {
    const build = (provinceId: string): NationOrder => ({
      nationId: 'rojo',
      order: { type: 'queueAction', actionType: 'build', provinceId, data: { building: 'port' } },
    });
    const state = newGame();
    const result = validateOrder(state, 'rojo', build('capital-roja').order);
    expect(result).toEqual({ ok: false, reason: 'La provincia no tiene rutas marítimas' });
    expect(validateOrder(state, 'rojo', build('isla').order).ok).toBe(true);
  });
});

describe('depósitos', () => {
  /** azul-2 aislado en llanura-norte con un depósito de reserva `reserve`. */
  function isolatedDepot(reserve: number): GameState {
    const state = cutNorth(newGame());
    province(state, 'llanura-norte').buildings = { depot: 1 };
    province(state, 'llanura-norte').depot = { reserve, connected: true };
    return state;
  }

  it('los ejércitos aislados gastan la reserva y aguantan hasta vaciarla', () => {
    const { state, events } = simulate(isolatedDepot(30), [], 10);
    // azul-2 tiene 3 unidades: 3 por tick, 10 ticks.
    expect(province(state, 'llanura-norte').depot?.reserve).toBe(0);
    expect(state.armies['azul-2']?.supply).toBe(100);
    expect(events).toContainEqual({
      type: 'depotIsolated',
      tick: 1,
      nationId: 'azul',
      provinceId: 'llanura-norte',
    });
    expect(events).toContainEqual({
      type: 'depotEmpty',
      tick: 10,
      nationId: 'azul',
      provinceId: 'llanura-norte',
    });
    expect(target(state, 'azul-2')).toBe(0);
    expect(simulate(state, [], 5).state.armies['azul-2']?.supply).toBeLessThan(100);
  });

  it('con poca reserva reparte lo que queda', () => {
    const state = isolatedDepot(2);
    expect(computeSupply(state).armies['azul-2']?.depotFactor).toBeCloseTo(2 / 3);
  });

  it('solo se rellena conectado con una capital', () => {
    const connected = newGame();
    province(connected, 'llanura-norte').buildings = { depot: 1 };
    connected.armies = {};
    const refilled = simulate(connected, [], 5).state;
    // Un depósito nuevo empieza vacío: 4 rellenos de 10 (el primer tick se crea vacío y rellena).
    expect(province(refilled, 'llanura-norte').depot?.reserve).toBe(50);

    const isolated = isolatedDepot(100);
    isolated.armies = {};
    expect(province(simulate(isolated, [], 5).state, 'llanura-norte').depot?.reserve).toBe(100);
  });
});

describe('saturación', () => {
  it('varios ejércitos por el mismo paso se reparten su capacidad en proporción', () => {
    const state = newGame();
    // puerto-norte: costa con infraestructura 2 → capacidad 20. Demanda total 10 + 15 + 5 = 30.
    state.armies['azul-2'] = createArmy('azul-2', 'azul', 'llanura-norte', infantry(10));
    state.armies['n1'] = createArmy('n1', 'azul', 'llanura-norte', infantry(15));
    state.armies['n2'] = createArmy('n2', 'azul', 'llanura-norte', infantry(5));
    const supply = computeSupply(state).armies;
    for (const id of ['azul-2', 'n1', 'n2']) {
      expect(supply[id]?.bottleneck).toMatchObject({ key: 'puerto-norte', load: 30 });
      expect(supply[id]?.target).toBeCloseTo((100 * 20) / 30);
    }
    // El reparto no depende del orden de los ejércitos.
    const reordered = {
      ...state,
      armies: Object.fromEntries(Object.entries(state.armies).reverse()),
    };
    expect(computeSupply(reordered).armies).toEqual(supply);
  });
});

describe('infraestructura', () => {
  const improve = (provinceId: string): NationOrder => ({
    nationId: 'azul',
    order: { type: 'queueAction', actionType: 'buildInfrastructure', provinceId, data: {} },
  });

  it('se construye nivel a nivel con el coste de cada nivel, hasta el máximo', () => {
    const state = newGame();
    const before = state.nations['azul']?.resources.money ?? 0;
    const queued = simulate(state, [improve('bosque-sur'), improve('bosque-sur')], 0);
    expect(queued.events.filter((e) => e.type === 'orderRejected')).toEqual([]);
    const cost = (SUPPLY.build[1]?.cost.money ?? 0) + (SUPPLY.build[2]?.cost.money ?? 0);
    expect(queued.state.nations['azul']?.resources.money).toBe(before - cost);
    expect(validateOrder(queued.state, 'azul', improve('bosque-sur').order)).toEqual({
      ok: false,
      reason: 'La infraestructura ya está (o estará) al nivel máximo',
    });
    const ticks = (SUPPLY.build[1]?.ticks ?? 0) + (SUPPLY.build[2]?.ticks ?? 0);
    const { state: done, events } = simulate(queued.state, [], ticks);
    expect(province(done, 'bosque-sur').infrastructure).toBe(3);
    expect(events.filter((e) => e.type === 'infrastructureImproved')).toHaveLength(2);
  });

  it('una provincia conquistada pierde un nivel', () => {
    const state = newGame();
    state.armies['ocupa'] = createArmy('ocupa', 'azul', 'montes-sur', infantry(3));
    delete state.armies['rojo-3'];
    const { state: end } = simulate(state, [], RULES.captureTicks);
    expect(province(end, 'montes-sur').owner).toBe('azul');
    expect(province(end, 'montes-sur').infrastructure).toBe(0);
  });
});

describe('red compartida entre aliados', () => {
  it('los aliados usan las fuentes y las provincias de los demás', () => {
    const state = newGame();
    // verde en capital-azul-este, sin pasar por su capital; azul en capital-verde.
    state.armies['v'] = createArmy('v', 'verde', 'capital-azul-este', infantry(2));
    state.armies['a'] = createArmy('a', 'azul', 'capital-verde', infantry(2));
    const result = computeSupply(state);
    expect(result.groupOf.get('azul')).toBe(result.groupOf.get('verde'));
    expect(result.armies['v']?.source).toBe('capital-azul-este');
    expect(result.armies['a']?.source).toBe('capital-verde');

    setRelation(state, 'azul', 'verde', 'peace');
    const apart = computeSupply(state);
    expect(apart.groupOf.get('azul')).not.toBe(apart.groupOf.get('verde'));
    // Sin alianza, 'a' solo llega desde la vecina capital-azul-este (último paso a territorio ajeno).
    expect(apart.armies['a']?.path).toEqual(['capital-azul-este', 'capital-verde']);
  });
});

describe('viewFor', () => {
  it('muestra la red propia y aliada, y oculta las reservas ajenas', () => {
    const state = newGame();
    province(state, 'capital-verde').buildings.depot = 1;
    province(state, 'capital-verde').depot = { reserve: 123.25, connected: true };
    province(state, 'bosque-este').depot = { reserve: 287.75, connected: true };
    const view = viewFor(state, 'azul');
    expect(view.supply.provinces['capital-verde']).toMatchObject({
      source: 'capital-verde',
      cost: 0,
    });
    expect(view.supply.provinces['llanura-norte']?.capacity).toBe(20);
    expect(view.supply.depots).toEqual({
      'capital-verde': { reserve: 123.25, max: 300, connected: true },
    });
    expect(JSON.stringify(view)).not.toContain('287.75');
    // Infraestructura: la ajena visible sí (bosque-este), la que no se ve no (la isla).
    expect(view.provinces['bosque-este']?.infrastructure).toBe(1);
    expect(view.provinces['isla']?.infrastructure).toBeNull();
    expect(view.provinces['isla']?.seaRoutes).toEqual([{ id: 'costa-este', distanceKm: 150 }]);

    const rojo = viewFor(state, 'rojo');
    expect(rojo.supply.depots['bosque-este']?.reserve).toBe(287.75);
    expect(JSON.stringify(rojo)).not.toContain('123.25');
  });
});

describe('determinismo', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const run = () => {
      const state = cutNorth(newGame());
      state.armies['isleños'] = createArmy('isleños', 'rojo', 'isla', infantry(6));
      return simulate(
        state,
        [{ nationId: 'rojo', order: { type: 'move', armyId: 'rojo-2', to: 'llanura-norte' } }],
        150,
      );
    };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
  });
});
