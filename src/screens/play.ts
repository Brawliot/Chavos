import { api, errorText, type GroupState } from '../api';
import { gameMeta, loadGame } from '../games/registry';
import { formatScore } from '../games/sdk';
import { runGame } from '../games/stage';
import { go } from '../router';
import { me } from '../session';
import { bindBack, busy, esc, icon, topbar, withData, type Cleanup, type ScreenCtx } from '../ui';

// Partida de un grupo: introducción -> 3, 2, 1 -> juego -> resultado
export function renderPlay(root: HTMLElement, ctx: ScreenCtx, id: string) {
  const practice = ctx.params.has('prueba');
  const back = `/grupo/${id}`;
  let stop: Cleanup | null = null;

  const result = withData(
    root,
    ctx,
    () => api.groupState(id),
    (g) => {
      intro(g);
      return () => stop?.();
    },
    topbar('', back),
  );

  function intro(g: GroupState): void {
    const meta = gameMeta(g.gameId);
    const left = g.attemptsPerDay - g.me.attemptsUsed;
    const blocked = meta.unknown
      ? meta.description
      : left <= 0
        ? 'Ya no te quedan intentos hoy.'
        : practice && g.me.practiceUsed
          ? 'Ya has usado el intento de prueba de hoy.'
          : null;
    const label = practice ? 'Intento de prueba' : `Intento ${g.me.attemptsUsed + 1} de ${g.attemptsPerDay}`;
    if (!blocked) void loadGame(meta.id).catch(() => {}); // precarga mientras lees las reglas

    root.innerHTML = `
      ${topbar(meta.name, back)}
      <main class="form-page play-intro">
        <div class="play-cover" style="background:${meta.color}">${icon(meta.icon)}</div>
        <h2>${esc(meta.name)}</h2>
        <p class="hint">${esc(meta.description)}</p>
        <div class="play-facts">
          <span class="pill pill-attempts">${icon(practice ? 'ti-school' : 'ti-refresh')} ${esc(label)}</span>
          <span class="pill pill-attempts">${icon(meta.score.better === 'higher' ? 'ti-trending-up' : 'ti-trending-down')} ${
            meta.score.better === 'higher' ? 'Gana quien más hace' : 'Gana quien menos tarda'
          }</span>
        </div>
        ${
          practice
            ? '<p class="hint">La prueba no cuenta para el ranking.</p>'
            : '<p class="hint">Si sales a mitad de partida, el intento se gasta.</p>'
        }
        <small class="error" role="alert" data-error style="display:block;text-align:center">${blocked ? esc(blocked) : ''}</small>
        ${
          blocked
            ? `<button class="btn btn-secondary" data-back="${back}">Volver al grupo</button>`
            : `<button class="btn btn-primary btn-play" data-start>${icon('ti-player-play')} Empezar</button>`
        }
      </main>`;
    bindBack(root);

    const startBtn = root.querySelector<HTMLButtonElement>('[data-start]');
    startBtn?.addEventListener('click', async () => {
      try {
        const attempt = await busy(startBtn, () => api.startAttempt(id, practice));
        if (!ctx.alive()) return;
        stop = runGame(root, gameMeta(attempt.gameId), {
          seed: attempt.seed,
          practice,
          label,
          onQuit: () => go(back),
          onFinish: (score) => void finished(g, attempt.attemptId, score),
        });
      } catch (e) {
        root.querySelector<HTMLElement>('[data-error]')!.textContent = errorText(e);
      }
    });
  }

  async function finished(before: GroupState, attemptId: string, score: number): Promise<void> {
    stop?.();
    stop = null;
    const meta = gameMeta(before.gameId);
    root.innerHTML = topbar(meta.name, back) + '<div class="state-view"><div class="spinner"></div><strong>Guardando…</strong></div>';

    let error: string | null = null;
    let after: GroupState | null = null;
    try {
      await api.finishAttempt(attemptId, score);
      after = await api.groupState(id);
    } catch (e) {
      error = errorText(e);
    }
    if (!ctx.alive()) return;

    const mine = after?.results?.find((r) => r.userId === me().id);
    const total = after?.results?.length ?? 0;
    const pos = mine && after?.results ? after.results.indexOf(mine) + 1 : null;
    const left = after ? after.attemptsPerDay - after.me.attemptsUsed : 0;
    const improved = !practice && mine?.points === score;

    root.innerHTML = `
      ${topbar(meta.name, back)}
      <main class="form-page result">
        <small class="result-label">${practice ? 'Intento de prueba' : 'Tu partida'}</small>
        <div class="result-score">${esc(formatScore(meta, score))}</div>
        ${
          error
            ? `<p class="error" style="text-align:center">${esc(error)}</p>`
            : practice
              ? '<p class="hint">La prueba no cuenta para el ranking. Ahora, a por la buena.</p>'
              : `
                <div class="result-facts">
                  <div class="stat"><small>Tu mejor de hoy</small><div>${mine ? esc(formatScore(meta, mine.points)) : '-'}</div></div>
                  <div class="stat"><small>Puesto de hoy</small><div style="color:var(--lime)">${pos ? `#${pos}<span> de ${total}</span>` : '-'}</div></div>
                  <div class="stat" style="grid-column:span 2"><small>Gemas si el día acaba así</small><div style="color:var(--lime)">+${mine?.gems ?? 0} ${icon('ti-diamond')}</div></div>
                </div>
                ${improved && mine && mine.attempts > 1 ? '<p class="hint">Has mejorado tu marca de hoy.</p>' : ''}`
        }
        ${
          !practice && left > 0 && !error
            ? `<button class="btn btn-primary" data-again>${icon('ti-refresh')} Otra vez (${left} ${left === 1 ? 'restante' : 'restantes'})</button>`
            : ''
        }
        ${
          practice && left > 0
            ? `<button class="btn btn-primary" data-real>${icon('ti-player-play')} Jugar de verdad</button>`
            : ''
        }
        <button class="btn btn-secondary" data-back="${back}">Ver el ranking</button>
      </main>`;
    bindBack(root);
    root.querySelector('[data-again]')?.addEventListener('click', () => go(`/grupo/${id}/jugar`));
    root.querySelector('[data-real]')?.addEventListener('click', () => go(`/grupo/${id}/jugar`));
  }

  return result;
}
