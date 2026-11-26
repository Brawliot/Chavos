import { RESOURCES, type GameView } from '@juego/shared';
import { backToLobby, confirmTurn } from '../actions';
import {
  describeEvent,
  END_REASONS,
  formatAmount,
  formatConfig,
  formatGameDate,
  formatRate,
  gameDay,
  isMajorEvent,
  RESOURCE_LABELS,
  type Names,
} from '../format';
import { store, type ReceivedEvent } from '../state';
import {
  button,
  card,
  connectionIndicator,
  errorBanner,
  header,
  watch,
  type ScreenContext,
} from '../ui/components';
import { h, replace } from '../ui/dom';

/** Eventos que se muestran (los más recientes). */
const SHOWN_EVENTS = 60;

function namesOf(view: GameView): Names {
  return {
    nation: (id) => (id === null ? 'nadie' : (view.nations[id]?.name ?? id)),
    province: (id) => view.provinces[id]?.name ?? id,
  };
}

function resourcesPanel(view: GameView): HTMLElement {
  const nation = view.nations[view.nationId];
  return h(
    'div',
    { class: 'resources' },
    ...RESOURCES.map((resource) =>
      h(
        'div',
        { class: 'resource' },
        h('span', { class: 'resource-label' }, RESOURCE_LABELS[resource]),
        h('span', { class: 'resource-value' }, formatAmount(nation?.resources?.[resource] ?? 0)),
        h('span', { class: 'resource-rate' }, formatRate(nation?.economy?.balance[resource] ?? 0)),
      ),
    ),
  );
}

function eventList(events: ReceivedEvent[], view: GameView | null): HTMLElement {
  if (events.length === 0) return h('p', { class: 'meta' }, 'Sin novedades en el frente.');
  const names = view
    ? namesOf(view)
    : { nation: (id: string | null) => id ?? 'nadie', province: (id: string) => id };
  return h(
    'ol',
    { class: 'events' },
    ...events
      .slice(0, SHOWN_EVENTS)
      .map(({ event }) =>
        h(
          'li',
          { class: isMajorEvent(event) ? 'event event-major' : 'event' },
          h('span', { class: 'event-date' }, formatGameDate(event.tick)),
          h('span', {}, describeEvent(event, names)),
        ),
      ),
  );
}

function resultPanel(view: GameView): HTMLElement | null {
  const result = view.result;
  if (!result) return null;
  const names = namesOf(view);
  return card(
    h('p', { class: 'stamp' }, 'Fin de las hostilidades'),
    h('h2', {}, `Vence: ${result.winners.map(names.nation).join(', ') || 'nadie'}`),
    h(
      'p',
      {},
      END_REASONS[result.reason],
      result.best ? ` · Mejor jugador: ${names.nation(result.best)}` : '',
    ),
    h(
      'ol',
      { class: 'ranking' },
      ...result.ranking.map((r) =>
        h(
          'li',
          {},
          names.nation(r.nationId),
          ` — ${Math.round(r.relative)} puntos${r.eliminated ? ' (eliminada)' : ''}`,
        ),
      ),
    ),
    button('Volver al lobby', backToLobby),
  );
}

/**
 * Partida (provisional, sin mapa): fecha de juego, recursos propios y los eventos que llegan,
 * para comprobar que todo fluye.
 */
export function gameScreen(ctx: ScreenContext): void {
  const date = h('p', { class: 'game-date' });
  const resources = h('div');
  const result = h('div');
  const turn = h('div');
  const events = h('div');
  const config = store.get().config;

  watch(
    ctx,
    (s) => s.view,
    (view) => {
      if (!view) return;
      replace(
        date,
        formatGameDate(view.tick),
        h('span', { class: 'meta' }, ` · día ${gameDay(view.tick)}`),
      );
      replace(resources, resourcesPanel(view));
      replace(result, resultPanel(view));
    },
  );
  watch(
    ctx,
    (s) => s.events,
    (list) => replace(events, eventList(list, store.get().view)),
  );
  // Por turnos: confirmar, y esperar a los demás hasta que llegue el turno siguiente.
  let confirmedAt: number | null = null;
  const renderTurn = () => {
    const { status, view } = store.get();
    if (config?.mode !== 'turns' || status !== 'running' || !view) {
      replace(turn, null);
      return;
    }
    replace(
      turn,
      card(
        confirmedAt === view.tick
          ? h('p', { class: 'notice' }, 'Turno confirmado. Esperando a los demás o al plazo…')
          : h(
              'div',
              { class: 'stack' },
              h('p', {}, 'Da tus órdenes y confirma el turno.'),
              button('Confirmar turno', async () => {
                const tick = view.tick;
                await confirmTurn();
                // Si el turno no ha avanzado todavía, se queda esperando.
                confirmedAt = tick;
                renderTurn();
              }),
            ),
      ),
    );
  };
  watch(ctx, (s) => `${s.status}|${s.view?.tick ?? ''}`, renderTurn);

  const view = store.get().view;
  const nationName = view ? (view.nations[view.nationId]?.name ?? '') : '';
  replace(
    ctx.root,
    h(
      'div',
      { class: 'screen' },
      header(
        nationName,
        config ? formatConfig(config) : null,
        connectionIndicator(ctx),
        button('Lobby', backToLobby, 'secondary'),
      ),
      errorBanner(ctx),
      date,
      result,
      resources,
      turn,
      h('h2', { class: 'section-title' }, 'Partes de guerra'),
      events,
    ),
  );
}
