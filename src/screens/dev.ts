// Zona de pruebas de juegos (solo en desarrollo): #/dev y #/dev/<juego>
// Sirve para crear un juego nuevo y probarlo sin grupos, intentos ni servidor.

import { ALL_GAMES, gameMeta } from '../games/registry';
import { formatScore } from '../games/sdk';
import { runGame } from '../games/stage';
import { go } from '../router';
import { testNotification } from '../push';
import { showUpdateBannerForTest } from '../update';
import { bindBack, esc, icon, topbar, type ScreenCtx } from '../ui';

export function renderDev(root: HTMLElement, ctx: ScreenCtx, gameId?: string) {
  if (!gameId) {
    root.innerHTML = `
      ${topbar('Zona de pruebas', '/')}
      <main class="form-page">
        <p class="hint" style="text-align:left;margin-top:0">Juegos registrados. Tócalos para probarlos sin gastar intentos. Cómo crear uno: <code>src/games/README.md</code>.</p>
        <div class="dev-list">
          ${ALL_GAMES.map(
            (g) => `
              <button class="game-pick" data-game="${esc(g.id)}">
                <span style="background:${g.color}">${icon(g.icon)}</span>
                <div style="min-width:0">
                  <div>${esc(g.name)} ${g.active === false ? '<small>(inactivo)</small>' : ''}</div>
                  <small style="color:var(--muted);font-weight:400">${g.score.better === 'higher' ? 'más es mejor' : 'menos es mejor'} · ${formatScore(g, g.score.min)} – ${formatScore(g, g.score.max)} · máx. ${g.maxSeconds} s</small>
                </div>
              </button>`,
          ).join('')}
        </div>
        <div class="section-title">Avisos</div>
        <p class="hint" style="text-align:left;margin-top:0">Enseña en este dispositivo cómo se ven. Pide permiso la primera vez.</p>
        <div class="btn-row">
          <button class="btn btn-secondary" data-note="new">Juego nuevo</button>
          <button class="btn btn-secondary" data-note="over">Te han superado</button>
        </div>
        <div class="section-title">Versión nueva</div>
        <button class="btn btn-secondary" data-update>Enseñar el aviso de versión nueva</button>
      </main>`;
    bindBack(root);
    root.querySelectorAll<HTMLElement>('[data-note]').forEach((el) =>
      el.addEventListener('click', async () => {
        if ((await Notification.requestPermission()) !== 'granted') return;
        if (el.dataset.note === 'new') await testNotification('los del pueblo', 'Nuevo juego: Toques. ¡A jugar!', '/#/grupo/pueblo');
        else await testNotification('clase 2ºB', 'Alcoholibri te ha superado en Reflejos. ¿Revancha?', '/#/grupo/clase');
      }),
    );
    root.querySelector('[data-update]')!.addEventListener('click', showUpdateBannerForTest);
    root.querySelectorAll<HTMLElement>('[data-game]').forEach((el) =>
      el.addEventListener('click', () => go(`/dev/${el.dataset.game}`)),
    );
    return;
  }

  const meta = gameMeta(gameId);
  // ?semilla=123 para repetir siempre la misma partida
  const seed = Number(ctx.params.get('semilla')) || Math.floor(Math.random() * 2_147_483_647);
  const stop = runGame(root, meta, {
    seed,
    practice: true,
    label: `Prueba · semilla ${seed}`,
    onQuit: () => go('/dev'),
    onFinish: (score) => {
      stop();
      root.innerHTML = `
        ${topbar(meta.name, '/dev')}
        <main class="form-page result">
          <small class="result-label">Resultado</small>
          <div class="result-score">${esc(formatScore(meta, score))}</div>
          <p class="hint">Valor guardado: ${score} · semilla ${seed}</p>
          <button class="btn btn-primary" data-again>${icon('ti-refresh')} Otra vez</button>
          <button class="btn btn-secondary" data-same>Repetir con la misma semilla</button>
        </main>`;
      bindBack(root);
      root.querySelector('[data-again]')!.addEventListener('click', () => go(`/dev/${gameId}?r=${Date.now()}`));
      root.querySelector('[data-same]')!.addEventListener('click', () => go(`/dev/${gameId}?semilla=${seed}&r=${Date.now()}`));
    },
  });
  return stop;
}
