import { continueSession, login, logout } from '../actions';
import { store } from '../state';
import { button, card, errorBanner, field, type ScreenContext } from '../ui/components';
import { h, replace } from '../ui/dom';

/** Inicio: elegir nombre, o continuar con el guardado. */
export function homeScreen(ctx: ScreenContext): void {
  const name = h('input', {
    class: 'input',
    attrs: {
      type: 'text',
      maxlength: 32,
      autocomplete: 'nickname',
      placeholder: 'Comandante…',
      enterkeyhint: 'go',
    },
  });
  const enter = () => {
    const value = name.value.trim();
    if (!value) {
      store.set({ error: 'Escribe un nombre' });
      return;
    }
    return login(value);
  };
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') enterButton.click();
  });
  const enterButton = button('Entrar', enter);

  const saved = store.get().player;
  const body = h('div', { class: 'stack' });
  if (saved) {
    replace(
      body,
      h('p', {}, 'Expediente abierto a nombre de ', h('strong', {}, saved.name), '.'),
      button(`Continuar como ${saved.name}`, continueSession),
      button('Entrar con otro nombre', () => logout(), 'secondary'),
    );
  } else {
    replace(body, field('Nombre visible', name, 'Lo verán los demás jugadores.'), enterButton);
  }

  replace(
    ctx.root,
    h(
      'div',
      { class: 'screen screen-narrow' },
      h(
        'div',
        { class: 'title-block' },
        h('p', { class: 'stamp' }, 'Alto secreto'),
        h('h1', { class: 'game-title' }, 'JuegoChavales'),
        h('p', { class: 'subtitle' }, 'Estrategia en la Segunda Guerra Mundial'),
      ),
      errorBanner(ctx),
      card(body),
    ),
  );
  if (!saved) name.focus();
}
