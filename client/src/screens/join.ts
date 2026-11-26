import { joinGame } from '../actions';
import { formatConfig } from '../format';
import { nationDescription, SIDE_LABELS } from '../nations';
import { store } from '../state';
import { button, card, errorBanner, header, type ScreenContext } from '../ui/components';
import { h, replace } from '../ui/dom';

/** Unirse: elegir una nación libre, con su descripción. */
export function joinScreen(ctx: ScreenContext): void {
  const game = store.get().game;
  if (!game) {
    store.set({ screen: 'lobby' });
    return;
  }
  const free = game.nations.filter((n) => game.freeNations.includes(n.id));
  replace(
    ctx.root,
    h(
      'div',
      { class: 'screen screen-narrow' },
      header(
        'Elige tu nación',
        `Partida de ${game.creator} · ${formatConfig(game.config)}`,
        button('Volver', () => store.set({ screen: 'lobby', game: null }), 'secondary'),
      ),
      errorBanner(ctx),
      ...(free.length > 0
        ? free.map((nation) =>
            card(
              h(
                'div',
                { class: 'nation-head' },
                h('h2', {}, nation.name),
                h('span', { class: `side side-${nation.side}` }, SIDE_LABELS[nation.side]),
              ),
              h('p', {}, nationDescription(nation.id)),
              button(`Dirigir ${nation.name}`, () => joinGame(nation.id)),
            ),
          )
        : [card(h('p', {}, 'No quedan naciones libres en esta partida.'))]),
    ),
  );
}
