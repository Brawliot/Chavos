import { DIPLOMACY } from '../data/diplomacy';
import { RESOURCES } from '../data/rules';
import { pairKey } from '../relations';
import type { NationId, Proposal, Resources, Side } from '../types';
import type { GameView } from '../view';
import {
  aliveNations,
  alliedIn,
  armisticeIn,
  atWarIn,
  pay,
  relationIn,
  reserveOf,
  type BotContext,
} from './context';
import { isBlocked } from './memory';
import { coalitionOf, coalitionWeight, nationWeight, type Situation } from './situation';

/**
 * La alianza no une dos coaliciones enfrentadas: nadie de una está en guerra o en armisticio con
 * nadie de la otra.
 */
function compatible(view: GameView, a: NationId, b: NationId): boolean {
  const ours = coalitionOf(view, a);
  const theirs = coalitionOf(view, b);
  return ours.every((x) => theirs.every((y) => !atWarIn(view, x, y) && !armisticeIn(view, x, y)));
}

/** Su coalición pesa claramente más que la de `other`. */
function winningAgainst(view: GameView, other: NationId): boolean {
  const ours = coalitionWeight(view, coalitionOf(view, view.nationId));
  return ours > coalitionWeight(view, coalitionOf(view, other)) * 1.5;
}

/** Comparten frontera (alguna provincia de una es vecina de alguna de la otra). */
function neighbors(view: GameView, a: NationId, b: NationId): boolean {
  return Object.values(view.provinces).some(
    (p) => p.owner === a && p.neighbors.some((n) => view.provinces[n.id]?.owner === b),
  );
}

/** Motivo del servidor para no firmar ya ese tratado (como treatyBlocker del motor). */
function treatyStillValid(view: GameView, proposal: Proposal): boolean {
  if (proposal.treaty === 'switchSide') return true;
  const { from, to } = proposal;
  switch (proposal.treaty) {
    case 'peace':
      return atWarIn(view, from, to) || armisticeIn(view, from, to);
    case 'armistice':
      return atWarIn(view, from, to) && !armisticeCooling(view, from, to);
    case 'alliance':
      return (
        relationIn(view, from, to) === 'peace' &&
        !armisticeIn(view, from, to) &&
        compatible(view, from, to)
      );
  }
}

function wantsTreaty(ctx: BotContext, situation: Situation, proposal: Proposal): boolean {
  const { view, params } = ctx;
  if (proposal.treaty === 'switchSide') {
    // Acepta a quien quiere unirse, salvo que vaya ganándole la guerra.
    return !(atWarIn(view, ctx.me, proposal.from) && winningAgainst(view, proposal.from));
  }
  switch (proposal.treaty) {
    case 'peace':
    case 'armistice':
      return situation.losing || (params.peaceful && !winningAgainst(view, proposal.from));
    case 'alliance':
      return (
        wantsAllies(ctx, situation) &&
        compatible(view, ctx.me, proposal.from) &&
        ctx.random() < 0.5 + params.allianceChance
      );
  }
}

/**
 * Responde a las propuestas que le llegan. Una aceptación puede cambiar relaciones, así que como
 * mucho acepta una por decisión (y después no da órdenes militares).
 */
function respond(ctx: BotContext, situation: Situation): void {
  const proposals = Object.values(ctx.view.diplomacy.proposals).sort((a, b) =>
    a.id < b.id ? -1 : 1,
  );
  for (const proposal of proposals) {
    if (proposal.treaty === 'switchSide') {
      const answered = proposal.accepted.includes(ctx.me) || proposal.rejected.includes(ctx.me);
      if (proposal.from === ctx.me || ctx.nation.side !== proposal.side || answered) continue;
    } else if (proposal.to !== ctx.me) {
      continue;
    }
    const accept = wantsTreaty(ctx, situation, proposal) && treatyStillValid(ctx.view, proposal);
    if (accept && ctx.relationsChanged) continue;
    ctx.orders.push({ type: 'respondTreaty', proposalId: proposal.id, accept });
    if (accept) ctx.relationsChanged = true;
  }
}

/** Ya hay una propuesta igual entre las dos (en cualquier sentido). */
function pending(view: GameView, treaty: Proposal['treaty'], a: NationId, b: NationId): boolean {
  return Object.values(view.diplomacy.proposals).some(
    (p) =>
      p.treaty === treaty &&
      p.treaty !== 'switchSide' &&
      ((p.from === a && p.to === b) || (p.from === b && p.to === a)),
  );
}

/** Hace poco que terminó un armisticio entre las dos (no se puede proponer otro todavía). */
function armisticeCooling(view: GameView, a: NationId, b: NationId): boolean {
  const ended = view.diplomacy.armisticeEnded[pairKey(a, b)];
  return ended !== undefined && view.tick < ended + DIPLOMACY.armisticeCooldownTicks;
}

/**
 * Busca (o acepta) alianzas. Un neutral solo si está amenazado: en guerra con alguien o con
 * ejércitos enemigos cerca.
 */
function wantsAllies(ctx: BotContext, situation: Situation): boolean {
  if (ctx.nation.side !== 'neutral') return true;
  const atWar = aliveNations(ctx.view).some((n) => atWarIn(ctx.view, ctx.me, n.id));
  return atWar || situation.threat.size > 0;
}

/** Pide la paz (o un armisticio) al enemigo más fuerte si va claramente perdiendo. */
function seekPeace(ctx: BotContext, situation: Situation): void {
  // Una propuesta dura un día: no insiste en cada decisión.
  if (!situation.losing || ctx.random() >= 0.25) return;
  const enemy = aliveNations(ctx.view)
    .filter((n) => atWarIn(ctx.view, ctx.me, n.id))
    .sort((a, b) => nationWeight(ctx.view, b.id) - nationWeight(ctx.view, a.id))[0];
  if (!enemy) return;
  // Tras un armisticio reciente con esa nación, la paz (otro armisticio aún no se puede pedir).
  const treaty =
    ctx.params.peaceful || armisticeCooling(ctx.view, ctx.me, enemy.id) ? 'peace' : 'armistice';
  if (pending(ctx.view, treaty, ctx.me, enemy.id)) return;
  if (isBlocked(ctx.memory, ctx.view, treaty, enemy.id)) return;
  ctx.orders.push({ type: 'proposeTreaty', treaty, target: enemy.id });
}

/** Propone una alianza a alguien en paz con quien no haya conflicto. */
function seekAlliance(ctx: BotContext, situation: Situation): void {
  if (!wantsAllies(ctx, situation) || ctx.random() >= ctx.params.allianceChance) return;
  const candidate = aliveNations(ctx.view).find(
    (n) =>
      n.id !== ctx.me &&
      relationIn(ctx.view, ctx.me, n.id) === 'peace' &&
      !armisticeIn(ctx.view, ctx.me, n.id) &&
      compatible(ctx.view, ctx.me, n.id) &&
      !pending(ctx.view, 'alliance', ctx.me, n.id) &&
      !isBlocked(ctx.memory, ctx.view, 'alliance', n.id),
  );
  if (candidate)
    ctx.orders.push({ type: 'proposeTreaty', treaty: 'alliance', target: candidate.id });
}

/** Si va perdiendo y es poco leal, pide pasarse al bando contrario. */
function seekSideSwitch(ctx: BotContext, situation: Situation): void {
  if (!situation.losing || ctx.random() >= ctx.params.disloyalty) return;
  const sides: Side[] = ['allies', 'axis'];
  const side = sides
    .filter((s) => s !== ctx.nation.side)
    .map((s) => ({
      s,
      weight: coalitionWeight(
        ctx.view,
        aliveNations(ctx.view)
          .filter((n) => n.side === s && n.id !== ctx.me)
          .map((n) => n.id),
      ),
    }))
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.weight - a.weight)[0]?.s;
  const already = Object.values(ctx.view.diplomacy.proposals).some(
    (p) => p.treaty === 'switchSide' && p.from === ctx.me,
  );
  if (side && !already && !isBlocked(ctx.memory, ctx.view, 'switchSide', side))
    ctx.orders.push({ type: 'proposeTreaty', treaty: 'switchSide', side });
}

/** Una nación agresiva y fuerte puede declarar la guerra a un vecino en paz mucho más débil. */
function seekWar(ctx: BotContext, situation: Situation): void {
  if (situation.losing || ctx.random() >= ctx.params.warChance) return;
  const ours = nationWeight(ctx.view, ctx.me);
  const victim = aliveNations(ctx.view)
    .filter(
      (n) =>
        n.id !== ctx.me &&
        relationIn(ctx.view, ctx.me, n.id) === 'peace' &&
        neighbors(ctx.view, ctx.me, n.id) &&
        nationWeight(ctx.view, n.id) * 2.5 < ours,
    )
    .sort((a, b) => nationWeight(ctx.view, a.id) - nationWeight(ctx.view, b.id))[0];
  if (!victim) return;
  ctx.orders.push({ type: 'declareWar', target: victim.id });
  ctx.relationsChanged = true;
}

/**
 * Diplomacia: responde propuestas, pide la paz si va perdiendo, busca alianzas y, según la
 * personalidad, cambia de bando o declara guerras.
 */
export function diplomacy(ctx: BotContext, situation: Situation): void {
  respond(ctx, situation);
  if (ctx.relationsChanged) return;
  seekPeace(ctx, situation);
  seekAlliance(ctx, situation);
  seekSideSwitch(ctx, situation);
  seekWar(ctx, situation);
}

// ---------------------------------------------------------------- ayuda

/** El aliado está en apuros: ha perdido una capital o combate en una de ellas. */
function inTrouble(view: GameView, nationId: NationId): boolean {
  const nation = view.nations[nationId];
  if (!nation) return false;
  return nation.capitals.some((c) => {
    const capital = view.provinces[c];
    return capital !== undefined && (capital.owner !== nationId || capital.combat !== null);
  });
}

/** Envía parte de su excedente a un aliado en apuros (como mucho uno cada 2 días). */
export function sendAid(ctx: BotContext): void {
  if (ctx.relationsChanged) return;
  const recent = ctx.nation.aid.sent.some((r) => ctx.view.tick - r.tick < 48);
  if (recent) return;
  const ally = aliveNations(ctx.view).find(
    (n) => n.id !== ctx.me && alliedIn(ctx.view, ctx.me, n.id) && inTrouble(ctx.view, n.id),
  );
  if (!ally) return;
  const reserve = reserveOf(ctx.nation, ctx.params);
  const resources: Partial<Resources> = {};
  for (const resource of RESOURCES) {
    const surplus = ctx.budget[resource] - reserve[resource];
    const amount = Math.floor(surplus * ctx.params.aidFraction);
    if (amount >= 20 && resource !== 'manpower') resources[resource] = amount;
  }
  if (Object.keys(resources).length === 0) return;
  ctx.orders.push({ type: 'sendResources', target: ally.id, resources });
  pay(ctx, 'aid', resources);
}
