// Escenario común de todas las partidas: cuenta atrás 3-2-1, barra con marcador y botón de salir,
// pausa al cambiar de app y cierre automático al pasar el tiempo máximo.
// El juego solo tiene que pintar dentro de su área y llamar a ctx.finish(puntuación).

import { loadGame } from './registry';
import { formatScore, seededRandom, worstScore, type GameInstance, type GameMeta } from './sdk';
import { esc, icon } from '../ui';

export interface StageOptions {
  seed: number;
  practice: boolean;
  /** Texto bajo el nombre del juego en la barra, p. ej. "Intento 2 de 3" */
  label: string;
  onFinish: (score: number) => void;
  /** El jugador sale a mitad de partida */
  onQuit: () => void;
}

/** Ajusta la puntuación a un entero dentro de los límites del juego */
export function clampScore(meta: GameMeta, score: number): number {
  if (!Number.isFinite(score)) return worstScore(meta);
  return Math.min(meta.score.max, Math.max(meta.score.min, Math.round(score)));
}

export function runGame(root: HTMLElement, meta: GameMeta, opts: StageOptions): () => void {
  root.innerHTML = `
    <div class="stage" style="--game-color:${meta.color}">
      <div class="stage-bar">
        <button class="icon-btn" data-quit aria-label="Salir de la partida">${icon('ti-x')}</button>
        <div class="stage-title">
          <b>${esc(meta.name)}</b>
          <small>${esc(opts.label)}</small>
        </div>
        <span class="pill pill-gems stage-score" data-score aria-live="polite">–</span>
      </div>
      <div class="stage-area" data-area></div>
      <div class="stage-count" data-count aria-live="assertive"></div>
      <div class="stage-confirm" data-confirm hidden>
        <div class="sheet open" role="alertdialog" aria-label="Salir de la partida">
          <div class="sheet-title" style="margin-top:0">¿Salir de la partida?</div>
          <p class="sheet-text">${
            opts.practice ? 'Perderás el intento de prueba.' : 'El intento se gasta igualmente y esta partida no contará.'
          }</p>
          <button class="btn btn-primary" data-resume>Seguir jugando</button>
          <button class="btn btn-secondary" data-leave style="margin-top:10px">Salir</button>
        </div>
      </div>
    </div>`;

  const area = root.querySelector<HTMLElement>('[data-area]')!;
  const countEl = root.querySelector<HTMLElement>('[data-count]')!;
  const scoreEl = root.querySelector<HTMLElement>('[data-score]')!;
  const confirm = root.querySelector<HTMLElement>('[data-confirm]')!;

  let instance: GameInstance | null = null;
  let finished = false;
  let disposed = false;
  let timeout = 0;
  const timers: number[] = [];

  function finish(score: number): void {
    if (finished || disposed) return;
    finished = true;
    clearTimeout(timeout);
    const final = clampScore(meta, score);
    scoreEl.textContent = formatScore(meta, final);
    // Un momento para ver el final del juego antes del resultado
    timers.push(window.setTimeout(() => opts.onFinish(final), 700));
  }

  async function start(): Promise<void> {
    const loading = loadGame(meta.id);
    for (const n of ['3', '2', '1']) {
      countEl.textContent = n;
      countEl.classList.remove('pop');
      void countEl.offsetWidth; // reinicia la animación
      countEl.classList.add('pop');
      await new Promise((r) => timers.push(window.setTimeout(r, 700)));
      if (disposed) return;
    }
    countEl.hidden = true;
    const mod = await loading;
    if (disposed) return;
    instance = await mod.mount(area, {
      seed: opts.seed,
      random: seededRandom(opts.seed),
      practice: opts.practice,
      setScore: (s) => {
        if (!finished) scoreEl.textContent = formatScore(meta, clampScore(meta, s));
      },
      finish,
    });
    // Tiempo máximo: si el juego no termina, se cierra con la peor puntuación
    timeout = window.setTimeout(() => finish(worstScore(meta)), meta.maxSeconds * 1000);
  }

  const onVisibility = () => {
    if (document.hidden) instance?.pause?.();
    else instance?.resume?.();
  };
  document.addEventListener('visibilitychange', onVisibility);

  root.querySelector('[data-quit]')!.addEventListener('click', () => {
    if (finished) return;
    instance?.pause?.();
    confirm.hidden = false;
  });
  root.querySelector('[data-resume]')!.addEventListener('click', () => {
    confirm.hidden = true;
    instance?.resume?.();
  });
  root.querySelector('[data-leave]')!.addEventListener('click', () => {
    finished = true;
    opts.onQuit();
  });

  start().catch((e) => {
    console.error(e);
    area.innerHTML = `<div class="state-view"><i class="ti ti-alert-triangle" aria-hidden="true"></i><strong>No se ha podido cargar el juego.</strong></div>`;
  });

  return () => {
    disposed = true;
    clearTimeout(timeout);
    timers.forEach(clearTimeout);
    document.removeEventListener('visibilitychange', onVisibility);
    try {
      instance?.destroy();
    } catch (e) {
      console.error(e);
    }
  };
}
