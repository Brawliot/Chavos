import type { GameDetail } from '@juego/shared';
import { backToLobby, refreshGame, startGame } from '../actions';
import { formatConfig } from '../format';
import { SIDE_LABELS } from '../nations';
import { store } from '../state';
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

const REFRESH_MS = 3000;

function roster(game: GameDetail): HTMLElement {
  const players = new Map(game.players.map((p) => [p.nationId, p.name]));
  const bots = game.nations.filter((n) => !players.has(n.id));
  return h(
    'div',
    { class: 'stack' },
    h(
      'ul',
      { class: 'roster' },
      ...game.nations.map((nation) =>
        h(
          'li',
          {},
          h(
            'span',
            {},
            nation.name,
            ' ',
            h('span', { class: `side side-${nation.side}` }, SIDE_LABELS[nation.side]),
          ),
          h('strong', {}, players.get(nation.id) ?? (nation.playable ? 'libre' : 'IA')),
        ),
      ),
    ),
    bots.length > 0
      ? h(
          'p',
          { class: 'notice' },
          `Al empezar, las naciones sin jugador las llevarán bots: ${bots.map((n) => n.name).join(', ')}.`,
        )
      : null,
  );
}

/** Sala de espera: jugadores unidos; el creador empieza la partida. */
export function waitingScreen(ctx: ScreenContext): void {
  const body = h('div', { class: 'stack' });
  watch(
    ctx,
    (s) => s.game,
    (game) => {
      if (!game) return;
      replace(
        body,
        h('p', { class: 'meta' }, formatConfig(game.config)),
        roster(game),
        game.youAreCreator
          ? button('Empezar la partida', startGame)
          : h('p', { class: 'notice' }, `Esperando a que ${game.creator} dé la orden de empezar…`),
      );
    },
  );
  const timer = window.setInterval(() => {
    refreshGame().catch(() => {});
  }, REFRESH_MS);
  ctx.onCleanup(() => window.clearInterval(timer));

  replace(
    ctx.root,
    h(
      'div',
      { class: 'screen screen-narrow' },
      header(
        'Sala de espera',
        `Partida de ${store.get().game?.creator ?? ''}`,
        connectionIndicator(ctx),
        button('Lobby', backToLobby, 'secondary'),
      ),
      errorBanner(ctx),
      card(body),
    ),
  );
}
