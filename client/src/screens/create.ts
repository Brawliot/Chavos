import { SPEEDS, type GameSettings, type Speed } from '@juego/shared';
import { createGame } from '../actions';
import { formatDuration } from '../format';
import { store } from '../state';
import {
  button,
  card,
  errorBanner,
  field,
  header,
  segmented,
  type ScreenContext,
} from '../ui/components';
import { h, replace } from '../ui/dom';

const TICKS_PER_TURN = [6, 12, 24];
const TURN_SECONDS = [300, 3600, 12 * 3600, 24 * 3600];
const DAYS = [7, 15, 30, 60];

/** Crear partida: modo (tiempo real con velocidad, o por turnos con ticks y plazo) y duración. */
export function createScreen(ctx: ScreenContext): void {
  let mode: GameSettings['mode'] = 'realtime';
  let speed: Speed = 4;
  let ticksPerTurn = 12;
  let turnSeconds = 3600;
  let days = 30;

  const realtimeOptions = field(
    'Velocidad',
    segmented(
      SPEEDS.map((s) => ({ value: s, label: `×${s}` })),
      speed,
      (value) => (speed = value),
    ),
    'Días de juego por cada día real.',
  );
  const turnOptions = h(
    'div',
    { class: 'stack' },
    field(
      'Horas de juego por turno',
      segmented(
        TICKS_PER_TURN.map((t) => ({ value: t, label: `${t} h` })),
        ticksPerTurn,
        (value) => (ticksPerTurn = value),
      ),
    ),
    field(
      'Plazo de cada turno',
      segmented(
        TURN_SECONDS.map((s) => ({ value: s, label: formatDuration(s) })),
        turnSeconds,
        (value) => (turnSeconds = value),
      ),
      'El turno avanza cuando todos confirman o al vencer el plazo.',
    ),
  );
  const showMode = () => {
    realtimeOptions.hidden = mode !== 'realtime';
    turnOptions.hidden = mode !== 'turns';
  };
  showMode();

  const submit = () =>
    createGame(
      mode === 'realtime' ? { mode, speed, days } : { mode, ticksPerTurn, turnSeconds, days },
    );

  replace(
    ctx.root,
    h(
      'div',
      { class: 'screen screen-narrow' },
      header(
        'Nueva partida',
        'Orden de operaciones',
        button('Volver', () => store.set({ screen: 'lobby' }), 'secondary'),
      ),
      errorBanner(ctx),
      card(
        h(
          'div',
          { class: 'stack' },
          field(
            'Modo',
            segmented(
              [
                { value: 'realtime', label: 'Tiempo real' },
                { value: 'turns', label: 'Por turnos' },
              ],
              mode,
              (value) => {
                mode = value as GameSettings['mode'];
                showMode();
              },
            ),
          ),
          realtimeOptions,
          turnOptions,
          field(
            'Duración',
            segmented(
              DAYS.map((d) => ({ value: d, label: `${d} días` })),
              days,
              (value) => (days = value),
            ),
          ),
          button('Crear y elegir nación', submit),
        ),
      ),
    ),
  );
}
