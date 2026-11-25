import { DIPLOMACY } from '../data/diplomacy';
import { setRelation } from '../relations';
import type { GameEvent, GameState } from '../types';

/**
 * 16. Caducan las propuestas sin respuesta y terminan los armisticios: si no han firmado la paz
 * antes, vuelven a la guerra (el combate empieza en el tick siguiente).
 */
export function expireTreaties(state: GameState, events: GameEvent[]): void {
  const { diplomacy } = state;
  for (const [key, endsAt] of Object.entries(diplomacy.armistices)) {
    if (endsAt > state.tick) continue;
    delete diplomacy.armistices[key];
    diplomacy.armisticeEnded[key] = state.tick;
    const [a, b] = key.split('|');
    if (a === undefined || b === undefined) continue;
    setRelation(state, a, b, 'war');
    events.push({ type: 'armisticeEnded', tick: state.tick, nations: [a, b] });
  }
  for (const proposal of Object.values(diplomacy.proposals)) {
    if (proposal.expiresAt > state.tick) continue;
    delete diplomacy.proposals[proposal.id];
    events.push({ type: 'proposalExpired', tick: state.tick, proposalId: proposal.id, proposal });
  }
}

/** 17. La reputación se recupera poco a poco hasta el máximo. */
export function recoverReputation(state: GameState): void {
  for (const nation of Object.values(state.nations)) {
    nation.reputation = Math.min(
      DIPLOMACY.maxReputation,
      nation.reputation + DIPLOMACY.reputationRecoveryPerTick,
    );
  }
}
