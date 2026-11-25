import { describe, expect, it } from 'vitest';
import { createArmy } from './armies';
import { DIPLOMACY } from './data/diplomacy';
import { RULES } from './data/rules';
import { createGame } from './game';
import { validateOrder } from './orders';
import { relation, setRelation } from './relations';
import { findRoute } from './route';
import { supplyNetworkOf } from './supply';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import { simulate } from './simulate';
import type { Army, GameEvent, GameState, NationOrder, Order } from './types';
import { viewFor, visibleProvinces } from './view';
import { totalStrength } from './world';

// Escenario: aliados azul (capital-azul y capital-azul-este) y verde; eje rojo y negro; gris
// neutral, en paz con todos. llanura-central no tiene dueño.

function newGame(): GameState {
  return createGame(TEST_SCENARIO, 42);
}

function withArmies(state: GameState, armies: Army[]): GameState {
  state.armies = {};
  for (const army of armies) state.armies[army.id] = army;
  return state;
}

function army(state: GameState, id: string): Army {
  const found = state.armies[id];
  if (!found) throw new Error(id);
  return found;
}

function nation(state: GameState, id: string) {
  const found = state.nations[id];
  if (!found) throw new Error(id);
  return found;
}

const declareWar = (by: string, target: string): NationOrder => ({
  nationId: by,
  order: { type: 'declareWar', target },
});
const propose = (
  by: string,
  treaty: 'peace' | 'alliance' | 'armistice',
  target: string,
): NationOrder => ({ nationId: by, order: { type: 'proposeTreaty', treaty, target } });
const proposeSwitch = (by: string, side: 'allies' | 'axis'): NationOrder => ({
  nationId: by,
  order: { type: 'proposeTreaty', treaty: 'switchSide', side },
});
const respond = (nationId: string, proposalId: string, accept = true): NationOrder => ({
  nationId,
  order: { type: 'respondTreaty', proposalId, accept },
});

function proposalIdOf(events: GameEvent[]): string {
  const proposed = events.find((e) => e.type === 'treatyProposed');
  if (proposed?.type !== 'treatyProposed') throw new Error('Sin propuesta');
  return proposed.proposal.id;
}

/** Propone y acepta un tratado entre dos naciones. */
function sign(
  state: GameState,
  treaty: 'peace' | 'alliance' | 'armistice',
  a: string,
  b: string,
): { state: GameState; events: GameEvent[] } {
  const proposed = simulate(state, [propose(a, treaty, b)], 0);
  return simulate(proposed.state, [respond(b, proposalIdOf(proposed.events))], 0);
}

function reason(state: GameState, { nationId, order }: { nationId: string; order: Order }) {
  const result = validateOrder(state, nationId, order);
  return result.ok ? 'ok' : result.reason;
}

describe('relaciones iniciales', () => {
  it('alianza dentro del bando, guerra con el contrario y paz con las neutrales', () => {
    const state = newGame();
    expect(relation(state, 'azul', 'verde')).toBe('alliance');
    expect(relation(state, 'rojo', 'negro')).toBe('alliance');
    expect(relation(state, 'azul', 'rojo')).toBe('war');
    expect(relation(state, 'verde', 'negro')).toBe('war');
    expect(relation(state, 'gris', 'azul')).toBe('peace');
    expect(relation(state, 'gris', 'rojo')).toBe('peace');
    // Compacta y simétrica: una entrada por par.
    expect(Object.keys(state.diplomacy.relations)).toHaveLength(10);
    expect(relation(state, 'rojo', 'azul')).toBe(relation(state, 'azul', 'rojo'));
  });
});

describe('combate según la relación', () => {
  it('en paz conviven; declarada la guerra, combaten al tick siguiente', () => {
    const state = withArmies(newGame(), [
      createArmy('a', 'azul', 'llanura-central', ['infantry']),
      createArmy('g', 'gris', 'llanura-central', ['infantry']),
      createArmy('v', 'verde', 'llanura-central', ['infantry']),
    ]);
    const calm = simulate(state, [], 5);
    expect(calm.events.some((e) => e.type === 'combatStarted')).toBe(false);
    expect(calm.state.provinces['llanura-central']?.combat).toBeNull();

    const war = simulate(calm.state, [declareWar('azul', 'gris')], 1);
    expect(war.events).toContainEqual({ type: 'warDeclared', tick: 5, by: 'azul', target: 'gris' });
    expect(war.events).toContainEqual({
      type: 'combatStarted',
      tick: 6,
      provinceId: 'llanura-central',
      nationIds: ['azul', 'gris'],
    });
    // Verde, aliado de azul y en paz con gris, no participa.
    expect(Object.keys(war.state.provinces['llanura-central']?.combat?.fortune ?? {})).toEqual([
      'azul',
      'gris',
    ]);
  });

  it('la persecución solo la hacen las naciones en guerra con el que se retira', () => {
    // rojo en guerra con azul y con gris; azul y gris en paz entre sí.
    const fleeingLoss = (withRojo: boolean): number => {
      const state = newGame();
      setRelation(state, 'rojo', 'gris', 'war');
      const fleeing: Army = {
        ...createArmy('b', 'azul', 'llanura-central', ['infantry']),
        retreat: { ticks: 1 },
        path: ['capital-azul'],
        formation: 'column',
      };
      const armies = [
        fleeing,
        createArmy('c', 'gris', 'llanura-central', ['infantry', 'infantry']),
      ];
      if (withRojo) armies.push(createArmy('a', 'rojo', 'llanura-central', ['infantry']));
      return 100 - totalStrength(army(simulate(withArmies(state, armies), [], 1).state, 'b'));
    };
    expect(fleeingLoss(false)).toBe(0); // gris está en paz con azul: no le persigue
    expect(fleeingLoss(true)).toBeGreaterThan(0); // rojo sí
  });
});

describe('visión y suministro entre aliados', () => {
  it('los aliados comparten visión', () => {
    const state = newGame();
    state.armies['explorador'] = createArmy('explorador', 'verde', 'isla', ['infantry']);
    expect(visibleProvinces(state, 'azul').has('isla')).toBe(true);
    setRelation(state, 'azul', 'verde', 'peace');
    expect(visibleProvinces(state, 'azul').has('isla')).toBe(false);
  });

  it('las capitales y provincias aliadas abastecen', () => {
    const allied = withArmies(newGame(), [
      createArmy('este', 'azul', 'capital-azul-este', ['infantry']),
    ]);
    nation(allied, 'azul').capitals = []; // sin capitales propias: solo la de verde
    expect(supplyNetworkOf(allied, 'azul').nodes['capital-verde']).toBeDefined();
    expect(army(simulate(allied, [], 30).state, 'este').supply).toBe(100);

    const alone = structuredClone(allied);
    setRelation(alone, 'azul', 'verde', 'peace');
    expect(army(simulate(alone, [], 30).state, 'este').supply).toBeLessThan(100);
  });
});

describe('varias capitales', () => {
  it('las dos partes de azul están abastecidas y perder una capital no corta la otra', () => {
    const start = withArmies(newGame(), [
      createArmy('oeste', 'azul', 'bosque-sur', ['infantry']),
      createArmy('este', 'azul', 'capital-azul-este', ['infantry']),
    ]);
    setRelation(start, 'azul', 'verde', 'peace'); // que solo cuenten las capitales de azul
    const both = simulate(start, [], 30).state;
    expect([army(both, 'oeste').supply, army(both, 'este').supply]).toEqual([100, 100]);

    const lost = structuredClone(start);
    const capital = lost.provinces['capital-azul'];
    if (capital) capital.owner = 'rojo';
    const after = simulate(lost, [], 30).state;
    expect(army(after, 'este').supply).toBe(100);
    expect(army(after, 'oeste').supply).toBeLessThan(100);
  });
});

describe('derecho de paso', () => {
  it('no se cruza una nación en paz, sí una aliada; se entra en provincias sin dueño', () => {
    const state = newGame();
    // Por capital-gris serían 120 km; rodeando por montes-sur (en guerra: se puede), 200.
    expect(findRoute(state, 'bosque-sur', 'costa-este', 'azul')).toEqual([
      'montes-sur',
      'costa-este',
    ]);
    expect(
      reason(state, {
        nationId: 'azul',
        order: { type: 'move', armyId: 'azul-3', to: 'capital-gris' },
      }),
    ).toBe('No hay ruta hasta el destino');
    expect(findRoute(state, 'capital-azul', 'llanura-central', 'azul')).toEqual([
      'llanura-central',
    ]);

    setRelation(state, 'azul', 'gris', 'alliance');
    expect(findRoute(state, 'bosque-sur', 'costa-este', 'azul')).toEqual([
      'capital-gris',
      'costa-este',
    ]);
  });
});

describe('tratados', () => {
  it('paz: los ejércitos en territorio ajeno se retiran y las rutas se revisan', () => {
    const state = withArmies(newGame(), [
      createArmy('invasor', 'azul', 'montes-sur', ['infantry']),
      {
        ...createArmy('marcha', 'azul', 'bosque-sur', ['infantry']),
        path: ['montes-sur', 'llanura-central', 'llanura-norte'],
      },
      { ...createArmy('destino', 'azul', 'llanura-central', ['infantry']), path: ['capital-roja'] },
    ]);
    const { state: peace, events } = sign(state, 'peace', 'azul', 'rojo');
    expect(relation(peace, 'azul', 'rojo')).toBe('peace');
    expect(events).toContainEqual({
      type: 'treatySigned',
      tick: 0,
      treaty: 'peace',
      nations: ['azul', 'rojo'],
    });
    const result = (id: string) => events.find((e) => e.type === 'armyRerouted' && e.armyId === id);
    expect(result('invasor')).toMatchObject({ result: 'withdrawing' });
    expect(result('marcha')).toMatchObject({ result: 'rerouted' });
    expect(result('destino')).toMatchObject({ result: 'stopped' });

    expect(army(peace, 'invasor').path).toEqual(['bosque-sur']);
    expect(army(peace, 'invasor').retreat).not.toBeNull();
    expect(army(peace, 'marcha').path).toEqual([
      'capital-azul',
      'llanura-central',
      'llanura-norte',
    ]);
    expect(army(peace, 'destino').path).toEqual([]);

    // 100 km en columna por bosque (4 × 1,5 × 0,7 = 4,2 km/tick): 24 ticks.
    const home = simulate(peace, [], 30).state;
    expect(army(home, 'invasor').province).toBe('bosque-sur');
    expect(army(home, 'invasor').retreat).toBeNull();
  });

  it('armisticio: paz temporal que vuelve a guerra al terminar salvo que firmen la paz', () => {
    const { state: truce } = sign(newGame(), 'armistice', 'azul', 'rojo');
    expect(relation(truce, 'azul', 'rojo')).toBe('peace');
    const ticks = DIPLOMACY.armisticeTicks;
    expect(relation(simulate(truce, [], ticks - 1).state, 'azul', 'rojo')).toBe('peace');
    const ended = simulate(truce, [], ticks);
    expect(relation(ended.state, 'azul', 'rojo')).toBe('war');
    expect(ended.events).toContainEqual({
      type: 'armisticeEnded',
      tick: ticks,
      nations: ['azul', 'rojo'],
    });

    const { state: lasting } = sign(truce, 'peace', 'azul', 'rojo');
    expect(lasting.diplomacy.armistices).toEqual({});
    expect(relation(simulate(lasting, [], ticks + 1).state, 'azul', 'rojo')).toBe('peace');
  });

  it('alianza solo entre naciones en paz', () => {
    const { state } = sign(newGame(), 'alliance', 'azul', 'gris');
    expect(relation(state, 'azul', 'gris')).toBe('alliance');
  });

  it('tras un armisticio hay que esperar para proponer otro a la misma nación', () => {
    const { state: truce } = sign(newGame(), 'armistice', 'azul', 'rojo');
    const ended = simulate(truce, [], DIPLOMACY.armisticeTicks).state;
    expect(relation(ended, 'azul', 'rojo')).toBe('war');
    expect(reason(ended, propose('azul', 'armistice', 'rojo'))).toBe(
      'Hace poco que terminó vuestro último armisticio',
    );
    // La paz sí se puede proponer; y otro armisticio, pasada la espera.
    expect(validateOrder(ended, 'azul', propose('azul', 'peace', 'rojo').order).ok).toBe(true);
    const later = simulate(ended, [], DIPLOMACY.armisticeCooldownTicks).state;
    expect(validateOrder(later, 'azul', propose('azul', 'armistice', 'rojo').order).ok).toBe(true);
    // Romper un armisticio también cuenta como terminarlo.
    const broken = simulate(truce, [declareWar('azul', 'rojo')], 0).state;
    expect(reason(broken, propose('rojo', 'armistice', 'azul'))).toBe(
      'Hace poco que terminó vuestro último armisticio',
    );
  });

  it('no hay alianza si uno es enemigo de un aliado (directo o indirecto) del otro', () => {
    // gris está en paz con todos, pero rojo está en guerra con azul, aliada de verde.
    const { state: withGris } = sign(newGame(), 'alliance', 'azul', 'gris');
    expect(reason(withGris, propose('gris', 'alliance', 'rojo'))).toBe(
      'Uno de los dos es enemigo de un aliado del otro',
    );
    // Tampoco al aceptar: la propuesta se hizo antes de que gris se aliara con azul.
    const proposed = simulate(newGame(), [propose('rojo', 'alliance', 'gris')], 0);
    const id = proposalIdOf(proposed.events);
    const allied = sign(proposed.state, 'alliance', 'azul', 'gris').state;
    expect(reason(allied, respond('gris', id))).toBe(
      'La propuesta ya no es válida: Uno de los dos es enemigo de un aliado del otro',
    );
  });

  it('declarar la guerra rompe las alianzas con los aliados del objetivo', () => {
    // azul, verde y gris aliadas entre sí; azul declara la guerra a verde.
    const start = newGame();
    setRelation(start, 'gris', 'verde', 'alliance');
    setRelation(start, 'azul', 'gris', 'alliance');
    const { state, events } = simulate(start, [declareWar('azul', 'verde')], 0);
    expect(relation(state, 'azul', 'verde')).toBe('war');
    // Rompe con verde (el objetivo) y con gris, que sigue aliada con verde.
    expect(relation(state, 'azul', 'gris')).toBe('peace');
    expect(events.filter((e) => e.type === 'allianceBroken')).toEqual([
      { type: 'allianceBroken', tick: 0, nations: ['azul', 'gris'], reason: 'war' },
    ]);
    const penalty = DIPLOMACY.reputationPenalty;
    expect(nation(state, 'azul').reputation).toBe(
      DIPLOMACY.initialReputation - 2 * penalty.breakAlliance - penalty.declareWarOnPeace,
    );
  });

  it('cambio de bando por mayoría: alianzas, guerras, retirada, moral y reputación', () => {
    const start = newGame();
    start.armies['negro-2'] = createArmy('negro-2', 'negro', 'costa-este', ['infantry']);
    const proposed = simulate(start, [proposeSwitch('negro', 'allies')], 0);
    const id = proposalIdOf(proposed.events);

    // Bando aliado: azul y verde. Hace falta más de la mitad: los dos.
    const half = simulate(proposed.state, [respond('azul', id)], 0).state;
    expect(nation(half, 'negro').side).toBe('axis');

    const { state, events } = simulate(half, [respond('verde', id)], 0);
    expect(events).toContainEqual({
      type: 'sideSwitched',
      tick: 0,
      nationId: 'negro',
      from: 'axis',
      to: 'allies',
    });
    expect(nation(state, 'negro').side).toBe('allies');
    expect(relation(state, 'negro', 'azul')).toBe('alliance');
    expect(relation(state, 'negro', 'verde')).toBe('alliance');
    expect(relation(state, 'negro', 'rojo')).toBe('war');
    expect(relation(state, 'negro', 'gris')).toBe('peace');
    expect(nation(state, 'negro').reputation).toBe(
      DIPLOMACY.initialReputation - DIPLOMACY.reputationPenalty.switchSide,
    );
    expect(army(state, 'negro-1').morale).toBe(100 - DIPLOMACY.switchSideMoralePenalty);
    // negro-2 estaba en territorio de rojo, su antiguo aliado: se retira a su capital.
    expect(army(state, 'negro-2').retreat).not.toBeNull();
    expect(army(state, 'negro-2').path).toEqual(['capital-negra']);
  });

  it('cambio de bando rechazado si la mayoría ya no es posible', () => {
    const proposed = simulate(newGame(), [proposeSwitch('negro', 'allies')], 0);
    const { state, events } = simulate(
      proposed.state,
      [respond('azul', proposalIdOf(proposed.events), false)],
      0,
    );
    expect(events.some((e) => e.type === 'treatyRejected')).toBe(true);
    expect(nation(state, 'negro').side).toBe('axis');
    expect(state.diplomacy.proposals).toEqual({});
  });
});

describe('propuestas y órdenes inválidas', () => {
  it('las propuestas caducan', () => {
    const proposed = simulate(newGame(), [propose('azul', 'peace', 'rojo')], 0);
    const id = proposalIdOf(proposed.events);
    const later = simulate(proposed.state, [], DIPLOMACY.proposalTicks);
    expect(later.events).toContainEqual(
      expect.objectContaining({
        type: 'proposalExpired',
        tick: DIPLOMACY.proposalTicks,
        proposalId: id,
      }),
    );
    expect(reason(later.state, respond('rojo', id))).toBe('Propuesta desconocida');
  });

  it('rechaza órdenes diplomáticas inválidas', () => {
    const state = newGame();
    expect(reason(state, propose('azul', 'peace', 'azul'))).toBe(
      'No puedes proponerte un tratado a ti mismo',
    );
    expect(reason(state, propose('azul', 'alliance', 'rojo'))).toBe(
      'Solo se alían naciones en paz',
    );
    expect(reason(state, propose('azul', 'armistice', 'gris'))).toBe(
      'Solo hay armisticio entre naciones en guerra',
    );
    expect(reason(state, propose('azul', 'peace', 'verde'))).toBe(
      'Solo se firma la paz con quien está en guerra o en armisticio',
    );
    expect(reason(state, propose('azul', 'peace', 'nadie'))).toBe('Nación desconocida');
    expect(reason(state, declareWar('azul', 'rojo'))).toBe('Ya estáis en guerra');
    expect(reason(state, declareWar('azul', 'azul'))).toBe('No puedes declararte la guerra');
    expect(reason(state, proposeSwitch('azul', 'allies'))).toBe('Ya estás en ese bando');
    const badSide = JSON.parse(
      '{"type":"proposeTreaty","treaty":"switchSide","side":"neutral"}',
    ) as Order;
    expect(reason(state, { nationId: 'gris', order: badSide })).toBe('Bando desconocido');
    const badTreaty = JSON.parse(
      '{"type":"proposeTreaty","treaty":"vasallaje","target":"rojo"}',
    ) as Order;
    expect(reason(state, { nationId: 'azul', order: badTreaty })).toBe('Tratado desconocido');

    const proposed = simulate(state, [propose('azul', 'peace', 'rojo')], 0);
    const id = proposalIdOf(proposed.events);
    expect(reason(proposed.state, propose('rojo', 'peace', 'azul'))).toBe(
      'Ya hay una propuesta igual pendiente',
    );
    // verde no ve la propuesta: el mismo error que una inexistente. azul la hizo: no es para él.
    expect(reason(proposed.state, respond('verde', id))).toBe('Propuesta desconocida');
    expect(reason(proposed.state, respond('azul', id))).toBe('La propuesta no es para ti');
    expect(reason(proposed.state, respond('rojo', 'p999'))).toBe('Propuesta desconocida');
  });

  it('no se acepta una propuesta que ha dejado de ser válida', () => {
    const proposed = simulate(newGame(), [propose('azul', 'alliance', 'gris')], 0);
    const id = proposalIdOf(proposed.events);
    const atWar = simulate(proposed.state, [declareWar('azul', 'gris')], 0).state;
    expect(reason(atWar, respond('gris', id))).toBe(
      'La propuesta ya no es válida: Solo se alían naciones en paz',
    );
  });
});

describe('reputación', () => {
  const initial = DIPLOMACY.initialReputation;
  const penalty = DIPLOMACY.reputationPenalty;

  it('baja al declarar la guerra, romper una alianza o romper un armisticio', () => {
    const onPeace = simulate(newGame(), [declareWar('azul', 'gris')], 0).state;
    expect(nation(onPeace, 'azul').reputation).toBe(initial - penalty.declareWarOnPeace);

    const onAlly = simulate(newGame(), [declareWar('azul', 'verde')], 0).state;
    expect(nation(onAlly, 'azul').reputation).toBe(
      initial - penalty.breakAlliance - penalty.declareWarOnPeace,
    );
    expect(relation(onAlly, 'azul', 'verde')).toBe('war');

    const { state: truce } = sign(newGame(), 'armistice', 'azul', 'rojo');
    const broken = simulate(truce, [declareWar('azul', 'rojo')], 0).state;
    expect(nation(broken, 'azul').reputation).toBe(initial - penalty.breakArmistice);
    expect(broken.diplomacy.armistices).toEqual({});
  });

  it('se recupera poco a poco hasta el máximo', () => {
    const start = simulate(newGame(), [declareWar('azul', 'gris')], 0).state;
    const later = simulate(start, [], 100).state;
    expect(nation(later, 'azul').reputation).toBeCloseTo(
      initial - penalty.declareWarOnPeace + 100 * DIPLOMACY.reputationRecoveryPerTick,
    );
    nation(later, 'gris').reputation = DIPLOMACY.maxReputation - 0.01;
    expect(nation(simulate(later, [], 10).state, 'gris').reputation).toBe(DIPLOMACY.maxReputation);
  });
});

describe('conquista con varios aliados', () => {
  it('conquista la nación aliada con más fuerza; empate por id', () => {
    const conquer = (azul: Army['units'][number]['type'][], verde: typeof azul) => {
      const state = withArmies(newGame(), [
        createArmy('a', 'azul', 'llanura-central', azul),
        createArmy('v', 'verde', 'llanura-central', verde),
      ]);
      return simulate(state, [], RULES.captureTicks).state.provinces['llanura-central']?.owner;
    };
    expect(conquer(['infantry'], ['infantry', 'infantry', 'infantry'])).toBe('verde');
    expect(conquer(['infantry'], ['infantry'])).toBe('azul');
  });

  it('no se conquista la provincia de una nación en paz ni la de un aliado', () => {
    // Un ejército de azul ya dentro de la provincia de verde (aliado): nunca la conquista.
    const ally = withArmies(newGame(), [createArmy('a', 'azul', 'capital-verde', ['infantry'])]);
    expect(simulate(ally, [], RULES.captureTicks).state.provinces['capital-verde']?.owner).toBe(
      'verde',
    );
  });
});

describe('viewFor con diplomacia', () => {
  it('relaciones, bandos y reputaciones públicos; propuestas solo para los implicados', () => {
    const { state } = simulate(
      newGame(),
      [propose('azul', 'peace', 'rojo'), proposeSwitch('negro', 'allies')],
      0,
    );
    const treaties = (nationId: string) =>
      Object.values(viewFor(state, nationId).diplomacy.proposals)
        .map((p) => p.treaty)
        .sort();
    expect(treaties('azul')).toEqual(['peace', 'switchSide']); // propone la paz y es del bando
    expect(treaties('rojo')).toEqual(['peace']);
    expect(treaties('verde')).toEqual(['switchSide']);
    expect(treaties('negro')).toEqual(['switchSide']);
    expect(treaties('gris')).toEqual([]);

    const view = viewFor(state, 'gris');
    expect(view.diplomacy.relations).toEqual(state.diplomacy.relations);
    expect(view.nations['azul']?.reputation).toBe(DIPLOMACY.initialReputation);
    expect(view.nations['negro']?.side).toBe('axis');
  });
});

describe('determinismo con diplomacia', () => {
  it('misma semilla y órdenes dan el mismo resultado', () => {
    const run = () => {
      const first = simulate(
        newGame(),
        [
          declareWar('azul', 'gris'),
          propose('rojo', 'armistice', 'verde'),
          proposeSwitch('negro', 'allies'),
        ],
        10,
      );
      const id = proposalIdOf(first.events);
      return simulate(first.state, [respond('verde', id)], 150);
    };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
  });
});
