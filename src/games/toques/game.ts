// Juego de ejemplo (más es mejor): toca el círculo, que salta a otro sitio, durante 20 segundos.

import { defineGame } from '../sdk';

const DURATION_MS = 20_000;
const SIZE = 72;

export default defineGame({
  mount(el, ctx) {
    el.innerHTML = `
      <div style="position:absolute;inset:0;overflow:hidden;touch-action:none;user-select:none">
        <div data-time style="position:absolute;top:12px;left:0;right:0;text-align:center;font-size:44px;font-weight:800;color:#fff;font-variant-numeric:tabular-nums;pointer-events:none">20</div>
        <button data-target aria-label="Toca" style="position:absolute;width:${SIZE}px;height:${SIZE}px;border-radius:50%;border:none;background:#c6f432;box-shadow:0 0 0 6px rgba(198,244,50,.25);cursor:pointer;touch-action:none"></button>
      </div>`;
    const area = el.firstElementChild as HTMLElement;
    const target = el.querySelector<HTMLButtonElement>('[data-target]')!;
    const timeEl = el.querySelector<HTMLElement>('[data-time]')!;

    let hits = 0;
    let remaining = DURATION_MS;
    let last = performance.now();
    let paused = false;
    let raf = 0;

    function place(): void {
      const w = area.clientWidth - SIZE;
      const h = area.clientHeight - SIZE - 80;
      target.style.left = `${Math.round(ctx.random() * Math.max(w, 0))}px`;
      target.style.top = `${80 + Math.round(ctx.random() * Math.max(h, 0))}px`;
    }

    function onHit(e: PointerEvent): void {
      e.preventDefault();
      if (paused || remaining <= 0) return;
      hits++;
      ctx.setScore(hits);
      place();
    }

    function tick(now: number): void {
      if (!paused) remaining -= now - last;
      last = now;
      timeEl.textContent = String(Math.max(0, Math.ceil(remaining / 1000)));
      if (remaining <= 0) {
        target.disabled = true;
        ctx.finish(hits);
        return;
      }
      raf = requestAnimationFrame(tick);
    }

    target.addEventListener('pointerdown', onHit);
    place();
    ctx.setScore(0);
    raf = requestAnimationFrame(tick);

    return {
      destroy() {
        cancelAnimationFrame(raf);
        target.removeEventListener('pointerdown', onHit);
        el.innerHTML = '';
      },
      pause() {
        paused = true;
      },
      resume() {
        paused = false;
        last = performance.now();
      },
    };
  },
});
