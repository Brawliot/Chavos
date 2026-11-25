import { describe, expect, it } from 'vitest';
import { playMatch } from './bots/match';
import { eventsFor } from './events';
import { pairKey } from './relations';
import { TEST_SCENARIO } from './scenarios/test-scenario';
import type { GameEvent, NationId, Proposal } from './types';
import { viewFor, type GameView } from './view';

/**
 * Comprobación independiente de eventsFor: cada evento entregado tiene que poder deducirse de la
 * vista de la nación (viewFor) en ese momento.
 */
function allowedByView(view: GameView, event: GameEvent): boolean {
  const me = view.nationId;
  const allied = (id: NationId) =>
    id === me || view.diplomacy.relations[pairKey(me, id)] === 'alliance';
  const sees = (id: string) => view.visibleProvinces.includes(id);
  const intercepted = (view.nations[me]?.intelReports ?? [])
    .filter((r) => r.kind === 'intercept' && r.success && (r.expiresAt ?? 0) > view.tick)
    .flatMap((r) => (r.target ? [r.target] : []));
  const involved = (p: Proposal, who: NationId) =>
    p.from === who ||
    (p.treaty === 'switchSide' ? view.nations[who]?.side === p.side : p.to === who);
  const knowsProposal = (p: Proposal) =>
    involved(p, me) || intercepted.some((target) => involved(p, target));

  switch (event.type) {
    case 'orderRejected':
    case 'actionCompleted':
    case 'actionsCancelled':
    case 'techResearched':
    case 'intelReport':
      return event.nationId === me;
    case 'armyArrived':
    case 'armySurrendered':
    case 'armyDestroyed':
      return allied(event.nationId) || sees(event.provinceId);
    case 'armyRetreating':
      return allied(event.nationId) || sees(event.from) || sees(event.to);
    case 'buildingCompleted':
    case 'unitsRecruited':
    case 'infrastructureImproved':
      return event.nationId === me || sees(event.provinceId);
    case 'armyOutOfSupply':
    case 'armyRerouted':
    case 'depotEmpty':
    case 'depotIsolated':
      return allied(event.nationId);
    case 'combatStarted':
      return sees(event.provinceId) || event.nationIds.some(allied);
    case 'combatEnded':
      return sees(event.provinceId) || event.winners.some(allied);
    case 'treatyProposed':
    case 'treatyRejected':
    case 'proposalExpired':
      return knowsProposal(event.proposal);
    case 'resourcesSent':
    case 'resourcesDelivered':
    case 'shipmentLost':
      return event.from === me || event.to === me;
    case 'spyDiscovered':
      return event.spy === me || event.target === me;
    case 'provinceConquered':
    case 'warDeclared':
    case 'treatySigned':
    case 'sideSwitched':
    case 'armisticeEnded':
    case 'allianceBroken':
    case 'nationEliminated':
    case 'gameEnded':
      return true;
  }
}

describe('eventsFor', () => {
  it('en una partida con bots ninguna nación recibe eventos que no puede conocer', () => {
    const nations = TEST_SCENARIO.nations.map((n) => n.id);
    const forbidden: string[] = [];
    const delivered = new Map<string, number>();
    let hidden = 0;
    let total = 0;
    playMatch(
      {
        scenario: TEST_SCENARIO,
        seed: 3,
        days: 30,
        bots: {
          azul: 'aggressive',
          rojo: 'defensive',
          verde: 'economic',
          negro: 'aggressive',
          gris: 'defensive',
        },
      },
      {
        onStep: (state, events) => {
          if (events.length === 0) return;
          total += events.length;
          for (const nationId of nations) {
            if (state.nations[nationId]?.eliminatedAt !== null) continue;
            const view = viewFor(state, nationId);
            const mine = eventsFor(state, nationId, events);
            hidden += events.length - mine.length;
            for (const event of mine) {
              delivered.set(event.type, (delivered.get(event.type) ?? 0) + 1);
              if (!allowedByView(view, event)) {
                forbidden.push(`${nationId} t${state.tick}: ${JSON.stringify(event)}`);
              }
            }
          }
        },
      },
    );
    expect(forbidden).toEqual([]);
    // La partida tiene de todo, y el filtro oculta parte (no lo deja pasar todo).
    expect(total).toBeGreaterThan(500);
    expect(hidden).toBeGreaterThan(0);
    for (const type of ['armyArrived', 'combatStarted', 'provinceConquered', 'actionCompleted']) {
      expect(delivered.get(type) ?? 0).toBeGreaterThan(0);
    }
  });

  it('los eventos privados solo llegan a su nación', () => {
    const events: GameEvent[] = [
      { type: 'techResearched', tick: 1, nationId: 'rojo', tech: 'refining' },
      { type: 'warDeclared', tick: 1, by: 'rojo', target: 'gris' },
    ];
    const state = playMatch({ scenario: TEST_SCENARIO, seed: 1, days: 1, bots: {} });
    expect(eventsFor(state, 'azul', events)).toEqual([events[1]]);
    expect(eventsFor(state, 'rojo', events)).toEqual(events);
  });
});
