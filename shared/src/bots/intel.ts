import { SPY_MISSIONS } from '../data/intel';
import type { BuildingType, SpyMissionType } from '../types';
import type { ProvinceView } from '../view';
import {
  affordable,
  aliveNations,
  atWarIn,
  queueHasRoom,
  queueOrder,
  type BotContext,
} from './context';
import { nationWeight } from './situation';

/** Edificios que más duele perder, para el sabotaje. */
const SABOTAGE_PRIORITY: BuildingType[] = ['factory', 'barracks', 'depot', 'fortification'];

function sabotageValue(province: ProvinceView): number {
  const buildings = province.buildings ?? {};
  return SABOTAGE_PRIORITY.reduce(
    (sum, building, index) => sum + (buildings[building] ?? 0) * (SABOTAGE_PRIORITY.length - index),
    0,
  );
}

/**
 * Inteligencia: de vez en cuando, una misión de espionaje contra el enemigo más fuerte. Sabotaje
 * si ve una provincia suya con edificios; si no, robar sus informes o interceptar sus
 * comunicaciones. No roba tecnología: no sabe qué tecnologías tiene el enemigo (no se ven) y el
 * servidor rechaza la misión si no hay ninguna que robar.
 */
export function spy(ctx: BotContext): void {
  if (ctx.random() >= ctx.params.spyChance || !queueHasRoom(ctx, 'intel', 1)) return;
  const target = aliveNations(ctx.view)
    .filter((n) => atWarIn(ctx.view, ctx.me, n.id))
    .sort((a, b) => nationWeight(ctx.view, b.id) - nationWeight(ctx.view, a.id))[0];
  if (!target) return;
  // Solo lo que se ve ahora: lo recordado puede haber cambiado (y el servidor lo rechazaría).
  const sabotage = Object.values(ctx.view.provinces)
    .filter((p) => p.owner === target.id && p.visibility === 'visible' && sabotageValue(p) > 0)
    .sort((a, b) => sabotageValue(b) - sabotageValue(a) || (a.id < b.id ? -1 : 1))[0];
  const mission: SpyMissionType = sabotage
    ? 'sabotage'
    : ctx.random() < 0.7
      ? 'stealIntel'
      : 'intercept';
  const cost = SPY_MISSIONS[mission].cost;
  if (!affordable(ctx, 'intel', cost)) return;
  queueOrder(
    ctx,
    'intel',
    {
      type: 'queueAction',
      actionType: 'spyMission',
      data:
        mission === 'sabotage' && sabotage
          ? { mission, target: target.id, province: sabotage.id }
          : { mission, target: target.id },
    },
    cost,
  );
}
