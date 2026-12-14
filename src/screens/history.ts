import { api, type HistoryDay, type Member } from '../api';
import { gameMeta } from '../games/registry';
import { formatScore } from '../games/sdk';
import { me } from '../session';
import { avatar, bindBack, busy, esc, icon, toast, topbar, withData, type ScreenCtx } from '../ui';

type People = Map<string, Pick<Member, 'username' | 'color'>>;

const GONE = { username: 'Ex miembro', color: 0 };
const dateFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export function dateLabel(date: string, today = new Date()): string {
  const d = new Date(`${date}T12:00:00Z`);
  const local = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate(), 12));
  const diff = Math.round((local.getTime() - d.getTime()) / 86_400_000);
  if (diff === 1) return 'Ayer';
  if (diff === 2) return 'Anteayer';
  return dateFmt.format(d);
}

/** "Tú: #3 · +30 gemas" o "No jugaste" */
function mine(day: HistoryDay): string {
  const i = day.results.findIndex((r) => r.userId === me().id);
  if (i < 0) return '<span class="muted">No jugaste</span>';
  return `Tú: <b>#${i + 1}</b> · +${day.results[i].gems} ${icon('ti-diamond')}`;
}

/** Ganador del día (o empate) */
function winner(day: HistoryDay, people: People): string {
  const game = gameMeta(day.gameId);
  if (day.results.length === 0) return '<div class="day-winner muted">Nadie jugó este día</div>';
  const best = day.results[0];
  const tied = day.results.filter((r) => r.points === best.points);
  const names = tied.map((r) => esc((people.get(r.userId) ?? GONE).username));
  return `
    <div class="day-winner">
      <span class="crowned">${icon('ti-crown')}${avatar(people.get(best.userId) ?? GONE, 40)}</span>
      <div><b>${names.join(' y ')}</b> ${tied.length > 1 ? 'empataron' : 'ganó'} con <b>${esc(formatScore(game, best.points))}</b></div>
    </div>`;
}

/** Resumen de ayer en la pantalla del grupo */
export function yesterdayCard(day: HistoryDay, people: People): string {
  const game = gameMeta(day.gameId);
  return `
    <section class="yesterday" aria-label="Resumen de ayer">
      <div class="yesterday-top">
        <small>Ayer · Día ${day.day} · ${esc(game.name)}</small>
        <button class="icon-btn small" data-action="dismiss-yesterday" aria-label="Ocultar resumen">${icon('ti-x')}</button>
      </div>
      ${winner(day, people)}
      <div class="yesterday-bottom">
        <span>${mine(day)}</span>
        <button class="link-btn" data-action="history">Historial ${icon('ti-chevron-right')}</button>
      </div>
    </section>`;
}

function dayCard(day: HistoryDay, people: People): string {
  const game = gameMeta(day.gameId);
  const rows = day.results
    .map((r, i) => {
      const p = people.get(r.userId) ?? GONE;
      return `
        <div class="hist-row ${r.userId === me().id ? 'me' : ''}">
          <span class="pos">#${i + 1}</span>
          ${avatar(p, 30)}
          <span class="who">${esc(p.username)}</span>
          <b>${esc(formatScore(game, r.points))}</b>
          <span class="pill small pill-gems">+${r.gems} ${icon('ti-diamond')}</span>
        </div>`;
    })
    .join('');
  return `
    <article class="day-card">
      <header>
        <span class="day-game" style="background:${game.color}">${icon(game.icon)}</span>
        <div>
          <b>Día ${day.day} · ${esc(game.name)}</b>
          <small>${esc(dateLabel(day.date))}</small>
        </div>
      </header>
      ${winner(day, people)}
      ${day.results.length ? `<div class="day-mine">${mine(day)}</div>` : ''}
      ${
        day.results.length > 1
          ? `<details><summary>Ranking completo (${day.results.length})</summary><div class="hist-rows">${rows}</div></details>`
          : ''
      }
    </article>`;
}

const PAGE = 10;

export function renderHistory(root: HTMLElement, ctx: ScreenCtx, id: string) {
  const shell = topbar('Historial', `/grupo/${id}`);
  return withData(
    root,
    ctx,
    () => Promise.all([api.groupState(id), api.history(id)]),
    ([g, days]) => {
      const people: People = new Map(g.members.map((m) => [m.id, m]));
      root.innerHTML = `
        ${shell}
        <main class="form-page history">
          <div class="history-head">
            <span class="pill pill-streak">${g.streak} ${icon('ti-flame')}</span>
            <span>${g.streak === 1 ? 'día jugando' : 'días seguidos jugando'} en ${esc(g.name)}</span>
          </div>
          ${
            days.length
              ? `<div class="day-list" data-list>${days.map((d) => dayCard(d, people)).join('')}</div>`
              : `<div class="state-view" style="min-height:40dvh">${icon('ti-calendar')}<strong>Todavía no hay días cerrados</strong><span>Mañana verás aquí cómo quedó hoy.</span></div>`
          }
          ${days.length === PAGE ? '<button class="btn btn-secondary" data-more>Ver días anteriores</button>' : ''}
        </main>`;
      bindBack(root);

      let last = days[days.length - 1]?.date;
      const more = root.querySelector<HTMLButtonElement>('[data-more]');
      more?.addEventListener('click', async () => {
        try {
          const page = await busy(more, () => api.history(id, last));
          if (!ctx.alive()) return;
          root.querySelector('[data-list]')!.insertAdjacentHTML('beforeend', page.map((d) => dayCard(d, people)).join(''));
          last = page[page.length - 1]?.date ?? last;
          if (page.length < PAGE) more.remove();
        } catch {
          toast('No se han podido cargar más días');
        }
      });
    },
    shell,
  );
}
