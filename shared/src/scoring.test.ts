import { describe, expect, it } from 'vitest';
import { createArmy } from './armies';
import { DIPLOMACY } from './data/diplomacy';
import { ENDGAME, SCORING } from './data/scoring';
import { AID, SOCIETY } from './data/society';
import { coalitions } from './endgame';
import { provinceProduction, stabilityFactor } from './economy';
import { createGame } from './game';
import { computeIndicators, relativeScore } from './indicators';
import { validateOrder } from './orders';
import { alliesOf, setRelation } from './relations';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import type { Army, GameState, Indicators, NationOrder, Order } from './types';
import { viewFor } from './view';

function newGame(maxTick?: number): GameState {
  return createGame(TEST_SCENARIO, 42, maxTick === undefined ? {} : { maxTick });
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

function indicators(state: GameState, id: string): Indicators {
  return computeIndicators(state, nation(state, id));
}

function reason(state: GameState, { nationId, order }: { nationId: string; order: Order }) {
  const result = validateOrder(state, nationId, order);
  return result.ok ? 'ok' : result.reason;
}

const send = (from: string, to: string, resources: Record<string, number>): NationOrder => ({
  nationId: from,
  order: { type: 'sendResources', target: to, resources },
});

describe('cada indicador responde a su causa', () => {
  it('perder provincias baja la fuerza territorial', () => {
    const state = newGame();
    const before = indicators(state, 'azul').matrix.territorial.strength;
    province(state, 'puerto-norte').owner = 'rojo';
    expect(indicators(state, 'azul').matrix.territorial.strength).toBeLessThan(before);
  });

  it('las provincias aisladas bajan el suministro territorial', () => {
    const state = newGame();
    expect(indicators(state, 'azul').matrix.territorial.supply).toBe(100);
    // Sin puerto-norte, llanura-norte queda aislada de toda fuente.
    province(state, 'puerto-norte').owner = 'rojo';
    expect(indicators(state, 'azul').matrix.territorial.supply).toBeLessThan(100);
  });

  it('las bajas bajan la fuerza militar; la moral y el suministro, sus celdas', () => {
    const state = newGame();
    const before = indicators(state, 'azul').matrix.military;
    for (const unit of army(state, 'azul-1').units) unit.strength /= 2;
    army(state, 'azul-2').morale = 30;
    army(state, 'azul-3').supply = 0;
    const after = indicators(state, 'azul').matrix.military;
    expect(after.strength).toBeLessThan(before.strength);
    expect(after.social).toBeLessThan(before.social);
    expect(after.supply).toBeLessThan(before.supply);
  });

  it('la escasez baja lo económico social; la falta de producción, el acceso', () => {
    const state = simulate(newGame(), [], 1).state;
    const before = indicators(state, 'azul').matrix.economic;
    nation(state, 'azul').resources.food = 0;
    nation(state, 'azul').economy.income.oil = 0;
    const after = indicators(state, 'azul').matrix.economic;
    expect(after.social).toBeLessThan(before.social);
    expect(after.supply).toBeLessThan(before.supply);
  });

  it('reputación, alianzas y ayuda mueven lo geopolítico', () => {
    const state = newGame();
    const before = indicators(state, 'azul').matrix.geopolitical;
    setRelation(state, 'azul', 'verde', 'peace');
    nation(state, 'azul').reputation = 20;
    nation(state, 'azul').aid.received.push({
      tick: 0,
      nationId: 'verde',
      resources: { money: 500 },
    });
    const after = indicators(state, 'azul').matrix.geopolitical;
    expect(after.strength).toBeLessThan(before.strength);
    expect(after.social).toBe(20);
    expect(after.supply).toBe(100);
  });
});

describe('conflictos entre aspectos', () => {
  it('conquistar sube lo territorial pero baja la estabilidad media', () => {
    const start = newGame();
    const before = indicators(start, 'azul').matrix.territorial;
    // azul-1 llega a llanura-central (sin dueño) en el tick 23 y la conquista en el 34.
    const { state, events } = simulate(
      start,
      [{ nationId: 'azul', order: { type: 'move', armyId: 'azul-1', to: 'llanura-central' } }],
      34,
    );
    expect(events.some((e) => e.type === 'provinceConquered')).toBe(true);
    const after = indicators(state, 'azul').matrix.territorial;
    expect(after.strength).toBeGreaterThan(before.strength);
    expect(after.social).toBeLessThan(before.social);
  });

  it('declarar la guerra baja la reputación y lo geopolítico social', () => {
    const start = newGame();
    const before = indicators(start, 'azul').matrix.geopolitical.social;
    const { state } = simulate(
      start,
      [{ nationId: 'azul', order: { type: 'declareWar', target: 'gris' } }],
      0,
    );
    expect(indicators(state, 'azul').matrix.geopolitical.social).toBe(
      before - DIPLOMACY.reputationPenalty.declareWarOnPeace,
    );
  });
});

describe('estabilidad y apoyo', () => {
  it('una provincia conquistada empieza baja y se recupera despacio', () => {
    const { state } = simulate(
      newGame(),
      [{ nationId: 'azul', order: { type: 'move', armyId: 'azul-1', to: 'llanura-central' } }],
      34,
    );
    const conquered = province(state, 'llanura-central');
    // El tick de la conquista ya se recupera un poco (paso 12, después del 6).
    expect(conquered.stability).toBeCloseTo(
      SOCIETY.conqueredStability + SOCIETY.stabilityRecoveryPerTick,
    );
    expect(conquered.support).toBeCloseTo(
      SOCIETY.conqueredSupport + SOCIETY.supportRecoveryPerTick,
    );
    const later = province(simulate(state, [], 100).state, 'llanura-central');
    expect(later.stability).toBeCloseTo(
      conquered.stability + 100 * SOCIETY.stabilityRecoveryPerTick,
    );
  });

  it('sin comida baja el apoyo en todas las provincias de la nación', () => {
    const state = newGame();
    for (const p of Object.values(state.provinces)) {
      if (p.owner === 'azul') {
        p.population = 0;
        p.support = 50;
      }
    }
    nation(state, 'azul').resources.food = 0;
    const after = simulate(state, [], 1).state;
    expect(province(after, 'capital-azul').support).toBeCloseTo(
      50 - SOCIETY.foodShortageSupportLossPerTick + SOCIETY.supportRecoveryPerTick,
    );
  });

  it('la estabilidad baja reduce la producción', () => {
    expect(stabilityFactor(100)).toBe(1);
    expect(stabilityFactor(50)).toBe(0.75);
    const state = newGame();
    const capital = province(state, 'capital-azul');
    const full = provinceProduction(capital, nation(state, 'azul')).money;
    capital.stability = 50;
    expect(provinceProduction(capital, nation(state, 'azul')).money).toBeCloseTo(full * 0.75);
  });

  it('las bajas en combate bajan el apoyo y las victorias lo suben', () => {
    const state = newGame();
    for (const p of Object.values(state.provinces)) p.support = 50;
    state.armies = {
      a: createArmy('a', 'azul', 'llanura-central', ['armor', 'armor', 'armor']),
      r: { ...createArmy('r', 'rojo', 'llanura-central', ['infantry']), morale: 15 },
    };
    // Tick 1: rojo pierde fuerza y se retira (azul gana el combate).
    const { state: after, events } = simulate(state, [], 1);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'combatEnded', winners: ['azul'] }),
    );
    const recovery = SOCIETY.supportRecoveryPerTick;
    expect(province(after, 'capital-azul').support).toBeGreaterThan(50 + recovery);
    expect(province(after, 'capital-roja').support).toBeLessThan(50 + recovery);
    expect(nation(after, 'azul').warStats.combatsWon).toBe(1);
    expect(nation(after, 'rojo').warStats.combatsLost).toBe(1);
  });
});

describe('ayuda entre aliados', () => {
  it('se cobra al enviar, llega tras AID.deliveryTicks y queda anotada', () => {
    const start = newGame();
    const sent = simulate(start, [send('azul', 'verde', { money: 100, food: 50 })], 0);
    expect(nation(sent.state, 'azul').resources.money).toBe(
      nation(start, 'azul').resources.money - 100,
    );
    expect(nation(sent.state, 'azul').aid.sent).toHaveLength(1);

    const before = simulate(sent.state, [], AID.deliveryTicks - 1).state;
    const after = simulate(sent.state, [], AID.deliveryTicks);
    expect(
      nation(after.state, 'verde').resources.money - nation(before, 'verde').resources.money,
    ).toBeGreaterThan(99);
    expect(after.events).toContainEqual(
      expect.objectContaining({ type: 'resourcesDelivered', to: 'verde' }),
    );
    expect(nation(after.state, 'verde').aid.received).toEqual([
      { tick: AID.deliveryTicks, nationId: 'azul', resources: { money: 100, food: 50 } },
    ]);
    // Pasada la ventana, se olvida.
    const old = simulate(after.state, [], AID.historyTicks).state;
    expect(nation(old, 'verde').aid.received).toEqual([]);
  });

  it('se pierde si al llegar ya no son aliados', () => {
    const sent = simulate(newGame(), [send('azul', 'verde', { money: 100 })], 0).state;
    const broken = simulate(
      sent,
      [{ nationId: 'azul', order: { type: 'declareWar', target: 'verde' } }],
      AID.deliveryTicks,
    );
    expect(broken.events).toContainEqual(
      expect.objectContaining({ type: 'shipmentLost', to: 'verde' }),
    );
    expect(nation(broken.state, 'verde').aid.received).toEqual([]);
  });

  it('rechaza envíos inválidos', () => {
    const state = newGame();
    expect(reason(state, send('azul', 'rojo', { money: 10 }))).toBe(
      'Solo se envían recursos a aliados',
    );
    expect(reason(state, send('azul', 'azul', { money: 10 }))).toBe(
      'No puedes enviarte recursos a ti mismo',
    );
    expect(reason(state, send('azul', 'verde', { money: 1e9 }))).toBe('Recursos insuficientes');
    expect(reason(state, send('azul', 'verde', { money: -5 }))).toBe('Recursos inválidos');
    expect(reason(state, send('azul', 'verde', { gold: 5 }))).toBe('Recursos inválidos');
    expect(reason(state, send('azul', 'verde', {}))).toBe('Recursos inválidos');
  });
});

describe('puntuación', () => {
  it('cada aspecto es la media ponderada de sus celdas y el total la de los aspectos', () => {
    const result = indicators(newGame(), 'azul');
    const { strength, social, supply } = result.matrix.military;
    const w = SCORING.dimensions.military;
    expect(result.aspects.military).toBeCloseTo(
      (strength * w.strength + social * w.social + supply * w.supply) /
        (w.strength + w.social + w.supply),
    );
    const a = SCORING.aspects;
    const sum = a.military + a.territorial + a.economic + a.geopolitical;
    expect(result.total).toBeCloseTo(
      (result.aspects.military * a.military +
        result.aspects.territorial * a.territorial +
        result.aspects.economic * a.economic +
        result.aspects.geopolitical * a.geopolitical) /
        sum,
    );
  });

  it('una nación pequeña con buen resultado supera a una grande con resultado mediocre', () => {
    const small = { military: 60, territorial: 60, economic: 60, geopolitical: 50 };
    const smallExpected = { military: 45, territorial: 50, economic: 55, geopolitical: 40 };
    const big = { military: 70, territorial: 70, economic: 70, geopolitical: 55 };
    const bigExpected = { military: 80, territorial: 78, economic: 76, geopolitical: 55 };
    const weightedTotal = (s: typeof small) =>
      s.military * 0.3 + s.territorial * 0.3 + s.economic * 0.2 + s.geopolitical * 0.2;
    expect(weightedTotal(big)).toBeGreaterThan(weightedTotal(small)); // en bruto gana la grande
    expect(relativeScore(small, smallExpected)).toBeGreaterThan(relativeScore(big, bigExpected));
  });

  it('se recalcula cada SCORING.intervalTicks y guarda un registro por día', () => {
    const state = newGame();
    expect(nation(state, 'azul').history).toHaveLength(1); // día 0
    const half = simulate(state, [], SCORING.intervalTicks - 1).state;
    expect(nation(half, 'azul').indicators).toEqual(nation(state, 'azul').indicators);
    const days = simulate(state, [], 3 * SCORING.ticksPerDay).state;
    expect(nation(days, 'azul').history.map((r) => r.day)).toEqual([0, 1, 2, 3]);
  });
});

describe('eliminación', () => {
  it('sin provincias: ejércitos rendidos, colas y propuestas canceladas, fuera de alianzas y votos', () => {
    const start = simulate(
      newGame(),
      [
        {
          nationId: 'negro',
          order: { type: 'proposeTreaty', treaty: 'armistice', target: 'azul' },
        },
        { nationId: 'gris', order: { type: 'proposeTreaty', treaty: 'switchSide', side: 'axis' } },
      ],
      0,
    ).state;
    province(start, 'capital-negra').owner = 'azul';
    const { state, events } = simulate(start, [], 1);

    expect(nation(state, 'negro').eliminatedAt).toBe(1);
    expect(events).toContainEqual({ type: 'nationEliminated', tick: 1, nationId: 'negro' });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'armySurrendered', armyId: 'negro-1' }),
    );
    expect(state.armies['negro-1']).toBeUndefined();
    expect(Object.values(state.diplomacy.proposals).map((p) => p.treaty)).toEqual(['switchSide']);
    expect(alliesOf(state, 'rojo')).toEqual(['rojo']);
    expect(
      reason(state, { nationId: 'negro', order: { type: 'declareWar', target: 'gris' } }),
    ).toBe('Tu nación ha sido eliminada');
    // El voto del bando del eje ya solo depende de rojo: con su sí, gris se cambia.
    const switchId = Object.keys(state.diplomacy.proposals)[0] ?? '';
    const voted = simulate(
      state,
      [{ nationId: 'rojo', order: { type: 'respondTreaty', proposalId: switchId, accept: true } }],
      0,
    );
    expect(nation(voted.state, 'gris').side).toBe('axis');
  });
});

describe('fin de partida', () => {
  it('por tiempo: coaliciones, coalición ganadora, mejor jugador y ranking', () => {
    const { state, events } = simulate(newGame(48), [], 200);
    expect(state.tick).toBe(48);
    const result = state.result;
    if (!result) throw new Error('Sin resultado');
    expect(result.reason).toBe('time');
    expect(result.coalitions.map((c) => c.nations)).toEqual([
      ['azul', 'verde'],
      ['gris'],
      ['negro', 'rojo'],
    ]);
    const best = [...result.coalitions].sort((a, b) => b.score - a.score)[0];
    expect(result.winners).toEqual(best?.nations);
    // El mejor jugador es la nación jugable de la coalición ganadora con más puntuación relativa;
    // si en ella no hay ninguna jugable (gris sola), no hay mejor jugador.
    const playable = result.winners.filter((id) => nation(state, id).playable);
    const winnerScores = playable.map((id) => nation(state, id).indicators.relative);
    if (playable.length === 0) expect(result.best).toBeNull();
    else
      expect(nation(state, result.best ?? '').indicators.relative).toBe(Math.max(...winnerScores));
    expect(result.ranking.map((r) => r.relative)).toEqual(
      [...result.ranking.map((r) => r.relative)].sort((a, b) => b - a),
    );
    expect(events).toContainEqual({ type: 'gameEnded', tick: 48, result });
  });

  it('las naciones no jugables no son mejor jugador ni aparecen en el ranking', () => {
    const state = newGame();
    expect(nation(state, 'gris').playable).toBe(false);
    expect(nation(state, 'azul').playable).toBe(true);
    // gris, aliada de todos: está en la coalición ganadora, pero no puede ser la mejor.
    for (const other of Object.keys(state.nations)) setRelation(state, 'gris', other, 'alliance');
    state.config.maxTick = 1;
    const result = simulate(state, [], 1).state.result;
    expect(result?.ranking.map((r) => r.nationId)).not.toContain('gris');
    expect(result?.best).not.toBe('gris');
  });

  it('victoria anticipada por capitales: gana la coalición que las controla', () => {
    const state = newGame();
    for (const capital of ['capital-roja', 'capital-negra', 'capital-gris']) {
      province(state, capital).owner = 'azul';
    }
    const { state: end } = simulate(state, [], 1);
    expect(end.result?.reason).toBe('capitals');
    expect(end.result?.winners).toEqual(['azul', 'verde']);
    // negro y gris se quedaron sin provincias: negro, eliminado, al final del ranking; gris no es
    // jugable y no aparece.
    expect(end.result?.ranking.map((r) => [r.nationId, r.eliminated]).at(-1)).toEqual([
      'negro',
      true,
    ]);
    expect(end.result?.ranking.map((r) => r.nationId)).not.toContain('gris');
    expect(ENDGAME.capitalsToWin).toBe(3);
  });

  it('victoria anticipada si todas las naciones vivas están aliadas', () => {
    const state = newGame();
    for (const a of Object.keys(state.nations)) {
      for (const b of Object.keys(state.nations)) setRelation(state, a, b, 'alliance');
    }
    expect(coalitions(state)).toHaveLength(1);
    const { state: end } = simulate(state, [], 1);
    expect(end.result?.reason).toBe('allAllied');
    expect(end.result?.winners).toEqual(['azul', 'gris', 'negro', 'rojo', 'verde']);
  });

  it('no termina por "todos aliados" si queda alguna guerra activa', () => {
    // Una sola coalición encadenada (azul–gris–rojo) con azul y rojo en guerra: no es el fin.
    const state = newGame();
    for (const [a, b] of [
      ['azul', 'gris'],
      ['gris', 'rojo'],
      ['rojo', 'negro'],
      ['azul', 'verde'],
    ] as const) {
      setRelation(state, a, b, 'alliance');
    }
    expect(coalitions(state)).toHaveLength(1);
    expect(simulate(state, [], 1).state.result).toBeNull();
  });

  it('tras el fin el estado queda cerrado', () => {
    const ended = simulate(newGame(10), [], 10).state;
    expect(ended.result).not.toBeNull();
    const { state, events } = simulate(
      ended,
      [{ nationId: 'azul', order: { type: 'move', armyId: 'azul-1', to: 'llanura-central' } }],
      50,
    );
    expect(state.tick).toBe(10);
    expect(events).toEqual([
      expect.objectContaining({ type: 'orderRejected', reason: 'La partida ha terminado' }),
    ]);
  });
});

describe('viewFor con indicadores', () => {
  it('lo propio completo; de los demás, solo puntuación total y aspecto geopolítico', () => {
    const state = simulate(newGame(), [], 24).state;
    const view = viewFor(state, 'azul');
    expect(view.nations['azul']?.indicators).toEqual(nation(state, 'azul').indicators);
    expect(view.nations['azul']?.history).toHaveLength(2);
    expect(view.nations['rojo']?.indicators).toBeNull();
    expect(view.nations['rojo']?.history).toBeNull();
    expect(view.nations['rojo']?.warStats).toBeNull();
    expect(view.nations['rojo']?.publicScore).toEqual({
      total: nation(state, 'rojo').indicators.total,
      geopolitical: nation(state, 'rojo').indicators.aspects.geopolitical,
      geopoliticalCells: nation(state, 'rojo').indicators.matrix.geopolitical,
    });
  });

  it('el resultado final es público y los envíos solo los ven los implicados', () => {
    const sent = simulate(newGame(30), [send('azul', 'verde', { money: 10 })], 0).state;
    expect(viewFor(sent, 'verde').shipments).toHaveLength(1);
    expect(viewFor(sent, 'rojo').shipments).toEqual([]);
    const ended = simulate(sent, [], 30).state;
    expect(viewFor(ended, 'gris').result).toEqual(ended.result);
  });
});

describe('determinismo con indicadores', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const orders: NationOrder[] = [
      { nationId: 'azul', order: { type: 'move', armyId: 'azul-2', to: 'capital-roja' } },
      send('verde', 'azul', { money: 100 }),
      { nationId: 'negro', order: { type: 'declareWar', target: 'gris' } },
    ];
    const a = simulate(newGame(), orders, 200);
    const b = simulate(newGame(), orders, 200);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
