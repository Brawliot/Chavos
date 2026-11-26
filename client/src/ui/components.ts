import { errorMessage } from '../api';
import { store, type AppState, type Connection } from '../state';
import { h, replace, type Child } from './dom';

/** Lo que recibe una pantalla: dónde pintarse y dónde anotar lo que hay que limpiar al salir. */
export interface ScreenContext {
  root: HTMLElement;
  onCleanup(fn: () => void): void;
}

/** Llama a `render` ahora y cada vez que cambie lo que devuelve `select` (hasta salir). */
export function watch<T>(
  ctx: ScreenContext,
  select: (state: AppState) => T,
  render: (value: T) => void,
): void {
  let last = select(store.get());
  render(last);
  ctx.onCleanup(
    store.subscribe((state) => {
      const value = select(state);
      if (value === last) return;
      last = value;
      render(value);
    }),
  );
}

/** Ejecuta una acción asíncrona mostrando el error si falla. */
export async function attempt(action: () => Promise<void>): Promise<void> {
  try {
    store.set({ error: null });
    await action();
  } catch (error) {
    store.set({ error: errorMessage(error) });
  }
}

/** Botón; mientras dura una acción asíncrona queda desactivado. */
export function button(
  label: string,
  onClick: () => void | Promise<void>,
  variant: 'primary' | 'secondary' | 'danger' = 'primary',
): HTMLButtonElement {
  const element = h('button', {
    class: `button button-${variant}`,
    attrs: { type: 'button' },
    on: {
      click: () => {
        element.disabled = true;
        void attempt(async () => onClick()).finally(() => {
          element.disabled = false;
        });
      },
    },
  });
  element.textContent = label;
  return element;
}

const CONNECTION_LABELS: Record<Connection, string> = {
  online: 'En línea',
  connecting: 'Conectando…',
  offline: 'Sin conexión',
};

/** Indicador de conexión con el servidor (WebSocket de la partida). */
export function connectionIndicator(ctx: ScreenContext): HTMLElement {
  const element = h('span', { class: 'connection', attrs: { role: 'status' } });
  watch(
    ctx,
    (s) => s.connection,
    (connection) => {
      element.dataset['state'] = connection;
      element.textContent = CONNECTION_LABELS[connection];
    },
  );
  return element;
}

/** Último error, con un botón para cerrarlo. */
export function errorBanner(ctx: ScreenContext): HTMLElement {
  const element = h('div', { class: 'error', attrs: { role: 'alert' } });
  watch(
    ctx,
    (s) => s.error,
    (error) => {
      element.hidden = error === null;
      replace(
        element,
        h('span', {}, error ?? ''),
        h(
          'button',
          {
            class: 'error-close',
            attrs: { type: 'button', 'aria-label': 'Cerrar' },
            on: { click: () => store.set({ error: null }) },
          },
          '×',
        ),
      );
    },
  );
  return element;
}

/** Cabecera de pantalla: título tipo expediente, subtítulo y lo que se ponga a la derecha. */
export function header(title: string, subtitle: Child = null, ...right: Child[]): HTMLElement {
  return h(
    'header',
    { class: 'header' },
    h('div', {}, h('h1', {}, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null),
    h('div', { class: 'header-right' }, ...right),
  );
}

/** Campo de formulario con su etiqueta. */
export function field(label: string, control: HTMLElement, hint: Child = null): HTMLElement {
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label),
    control,
    hint ? h('span', { class: 'field-hint' }, hint) : null,
  );
}

/** Selector de opciones como botones grandes (cómodos con el dedo). */
export function segmented<T extends string | number>(
  options: { value: T; label: string }[],
  initial: T,
  onChange: (value: T) => void,
): HTMLElement {
  const container = h('div', { class: 'segmented', attrs: { role: 'radiogroup' } });
  const buttons: HTMLButtonElement[] = options.map((option, index) =>
    h(
      'button',
      {
        class: 'segment',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(option.value === initial),
        },
        on: {
          click: () => {
            buttons.forEach((b, i) => b.setAttribute('aria-checked', String(i === index)));
            onChange(option.value);
          },
        },
      },
      option.label,
    ),
  );
  replace(container, ...buttons);
  return container;
}

/** Tarjeta (bloque con borde de documento). */
export function card(...children: Child[]): HTMLElement {
  return h('section', { class: 'card' }, ...children);
}
