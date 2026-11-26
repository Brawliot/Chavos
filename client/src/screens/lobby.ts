import type { GameSummary } from '@juego/shared';
import { chooseGame, logout, openGame } from '../actions';
import { api } from '../api';
import { formatConfig } from '../format';
import { store } from '../state';
import { button, card, errorBanner, header, type ScreenContext } from '../ui/components';
import { h, replace } from '../ui/dom';

const REFRESH_MS = 5000;

function gameCard(game: GameSummary): HTMLElement {
  const names = new Map(game.nations.map((n) => [n.id, n.name]));
  const free = game.freeNations.map((id) => names.get(id) ?? id);
  return card(
    h('h2', {}, `Partida de ${game.creator}`),
    h('p', { class: 'meta' }, formatConfig(game.config)),
    h(
      'p',
      {},
      game.players.length === 1 ? '1 jugador' : `${game.players.length} jugadores`,
      ' · ',
      free.length > 0 ? `Libres: ${free.join(', ')}` : 'Sin naciones libres',
    ),
    free.length > 0 ? button('Unirse', () => chooseGame(game.gameId)) : null,
  );
}

/** Lobby: partidas abiertas (se refrescan solas) y crear partida. */
export function lobbyScreen(ctx: ScreenContext): void {
  const player = store.get().player;
  const list = h('div', { class: 'stack' }, h('p', { class: 'meta' }, 'Cargando partidas…'));
  const current = h('div');

  const refresh = async () => {
    if (!player) return;
    const games = await api.listGames(player.token);
    replace(
      list,
      ...(games.length > 0
        ? games.map(gameCard)
        : [h('p', { class: 'meta' }, 'No hay partidas abiertas. Crea una.')]),
    );
    // Si ya está en una partida (por ejemplo, tras volver al lobby), puede regresar a ella.
    const me = await api.me(player.token);
    replace(
      current,
      me.gameId
        ? card(
            h('p', {}, 'Tienes una partida en marcha.'),
            button('Volver a mi partida', () => openGame(me.gameId ?? '', me.nationId)),
          )
        : null,
    );
  };
  const tick = () => {
    refresh().catch((error: unknown) =>
      store.set({ error: error instanceof Error ? error.message : 'Error' }),
    );
  };
  tick();
  const timer = window.setInterval(tick, REFRESH_MS);
  ctx.onCleanup(() => window.clearInterval(timer));

  replace(
    ctx.root,
    h(
      'div',
      { class: 'screen' },
      header(
        'Cuartel general',
        player ? `Comandante ${player.name}` : null,
        button('Salir', () => logout(), 'secondary'),
      ),
      errorBanner(ctx),
      current,
      h(
        'div',
        { class: 'toolbar' },
        button('Crear partida', () => store.set({ screen: 'create' })),
        button('Actualizar', refresh, 'secondary'),
      ),
      h('h2', { class: 'section-title' }, 'Partidas abiertas'),
      list,
    ),
  );
}
