// Juego de ejemplo (menos es mejor): 5 rondas de tiempo de reacción. Cuenta la media en milisegundos.

import { defineGame } from '../sdk';

const ROUNDS = 5;
const MAX_MS = 2000; // una ronda sin tocar cuenta como 2 segundos
const MIN_MS = 80; // por debajo es imposible: se toma como adelantarse

type Phase = 'wait' | 'go' | 'early' | 'done';

export default defineGame({
  mount(el, ctx) {
    el.innerHTML = `
      <button data-pad style="position:absolute;inset:0;width:100%;border:none;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;font:inherit;cursor:pointer;touch-action:none;user-select:none;transition:background .1s">
        <span data-big style="font-size:40px;font-weight:800"></span>
        <span data-small style="font-size:16px;opacity:.85"></span>
      </button>`;
    const pad = el.querySelector<HTMLButtonElement>('[data-pad]')!;
    const big = el.querySelector<HTMLElement>('[data-big]')!;
    const small = el.querySelector<HTMLElement>('[data-small]')!;

    const times: number[] = [];
    let phase: Phase = 'wait';
    let goAt = 0;
    let timer = 0;

    function show(bg: string, title: string, sub: string, color = '#fff'): void {
      pad.style.background = bg;
      pad.style.color = color;
      big.textContent = title;
      small.textContent = sub;
    }

    function average(): number {
      return Math.round(times.reduce((a, b) => a + b, 0) / times.length);
    }

    function startRound(): void {
      phase = 'wait';
      show('#2e2a55', 'Espera…', `Ronda ${times.length + 1} de ${ROUNDS}`);
      const delay = 1200 + Math.round(ctx.random() * 2300);
      timer = window.setTimeout(() => {
        phase = 'go';
        goAt = performance.now();
        show('#c6f432', '¡Ya!', 'Toca', '#173404');
        timer = window.setTimeout(() => record(MAX_MS), MAX_MS);
      }, delay);
    }

    function record(ms: number): void {
      clearTimeout(timer);
      times.push(Math.min(MAX_MS, Math.max(MIN_MS, Math.round(ms))));
      ctx.setScore(average());
      if (times.length >= ROUNDS) {
        phase = 'done';
        show('#14122b', `${average()} ms`, 'Tiempo medio');
        ctx.finish(average());
        return;
      }
      show('#14122b', `${Math.round(ms)} ms`, 'Toca para seguir');
      phase = 'early'; // espera un toque para la siguiente ronda
    }

    function onTap(e: PointerEvent): void {
      e.preventDefault();
      if (phase === 'go') {
        record(performance.now() - goAt);
      } else if (phase === 'wait') {
        clearTimeout(timer);
        show('#a32d2d', 'Demasiado pronto', 'Toca para repetir la ronda');
        phase = 'early';
      } else if (phase === 'early') {
        startRound();
      }
    }

    pad.addEventListener('pointerdown', onTap);
    startRound();

    return {
      destroy() {
        clearTimeout(timer);
        pad.removeEventListener('pointerdown', onTap);
        el.innerHTML = '';
      },
      // Si cambias de app a mitad de ronda, esa ronda se repite al volver
      pause() {
        if (phase === 'wait' || phase === 'go') {
          clearTimeout(timer);
          phase = 'early';
          show('#2e2a55', 'En pausa', 'Toca para repetir la ronda');
        }
      },
    };
  },
});
