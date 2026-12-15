import { api, type GroupSummary } from '../api';
import { GROUP_COLORS } from '../constants';
import { gameMeta } from '../games/registry';
import { go } from '../router';
import { me } from '../session';
import { avatar, esc, groupBadge, icon, withData, type ScreenCtx } from '../ui';

type Tab = 'groups' | 'profile';
let tab: Tab = 'groups';

function myRank(g: GroupSummary): number {
  return g.members.find((m) => m.id === me().id)?.rank ?? g.members.length;
}

function rankClass(rank: number): string {
  if (rank === 1) return 'first';
  if (rank <= 3) return 'podium';
  return '';
}

function groupCard(g: GroupSummary): string {
  const game = gameMeta(g.gameId);
  const [bg, fg] = GROUP_COLORS[g.color % GROUP_COLORS.length];
  const rank = myRank(g);
  return `
    <button class="group-card" data-group="${esc(g.id)}" style="background:${bg};--group-bg:${bg}">
      <div class="group-thumb" style="background:${game.color}">${icon(game.icon)}</div>
      <div class="group-body">
        <div class="stack">${g.members.slice(0, 8).map((m) => avatar(m, 36)).join('')}</div>
        <div class="group-info">
          <div style="display:flex;gap:10px;align-items:center;min-width:0">
            ${g.photo ? groupBadge(g, 42) : ''}
            <div style="min-width:0">
              <div class="group-name">${esc(g.name)}</div>
              <div class="group-game" style="color:${fg}">${esc(game.name)}${g.mode === 'random' ? ` ${icon('ti-dice-5')}` : ''}</div>
            </div>
          </div>
          <div class="group-pills">
            <span class="pill pill-streak" title="Racha"><span class="sr-only">Racha: </span>${g.streak} ${icon('ti-flame')}</span>
            <span class="pill pill-rank ${rankClass(rank)}" title="Tu puesto"><span class="sr-only">Tu puesto: </span>#${rank} ${icon('ti-trophy')}</span>
          </div>
        </div>
      </div>
    </button>`;
}

function groupsView(groups: GroupSummary[]): string {
  if (groups.length === 0) {
    return `
      <div class="home-list">
        <div class="empty-slot">
          ${icon('ti-mood-smile')}
          <strong>Monta tu primer grupo</strong>
          <div>Juega cada día con tus amigos y sube en la clasificación.</div>
        </div>
        <button class="btn btn-primary" data-action="create">Crear grupo</button>
        <button class="btn btn-secondary" data-action="join">Unirse a un grupo</button>
      </div>`;
  }
  return `
    <div class="home-list">
      ${groups.map(groupCard).join('')}
      <div class="btn-row">
        <button class="btn btn-secondary" data-action="create">${icon('ti-plus')} Crear</button>
        <button class="btn btn-secondary" data-action="join">Unirse</button>
      </div>
    </div>`;
}

function profileView(groups: GroupSummary[]): string {
  const p = me();
  const best = groups.length ? Math.min(...groups.map(myRank)) : null;
  const streak = groups.length ? Math.max(...groups.map((g) => g.streak)) : 0;
  const gems = groups.reduce((sum, g) => sum + (g.members.find((m) => m.id === p.id)?.gems ?? 0), 0);
  return `
    <div class="profile">
      ${avatar(p, 96)}
      <h2 style="margin:12px 0 0">${esc(p.username)}</h2>
      <div style="color:var(--muted)">${groups.length} ${groups.length === 1 ? 'grupo' : 'grupos'}</div>
      <div class="profile-stats">
        <div class="stat"><small>Mejor puesto</small><div style="color:var(--lime)">${best ? '#' + best : '-'}</div></div>
        <div class="stat"><small>Racha máxima</small><div style="color:var(--coral)">${streak}</div></div>
        <div class="stat" style="grid-column:span 2"><small>Gemas en total</small><div style="color:var(--lime)">${gems}</div></div>
      </div>
      <button class="btn btn-secondary" data-action="edit-profile" style="margin-top:20px">${icon('ti-pencil')} Editar perfil</button>
    </div>`;
}

const SHELL = `
  <header class="topbar" style="display:flex;align-items:center;justify-content:space-between">
    <span class="home-title">chavales</span>
    <button class="icon-btn" data-action="settings" aria-label="Ajustes">${icon('ti-settings')}</button>
  </header>`;

export function renderHome(root: HTMLElement, ctx: ScreenCtx) {
  return withData(
    root,
    ctx,
    () => api.myGroups(),
    (groups) => {
      // ?vacio en la URL: ver la pantalla sin grupos
      const shown = new URLSearchParams(location.search).has('vacio') ? [] : groups;
      root.innerHTML = `
        ${SHELL}
        <main>${tab === 'groups' ? groupsView(shown) : profileView(shown)}</main>
        <nav class="bottombar">
          <div class="tabbar">
            <button class="${tab === 'groups' ? 'on' : ''}" data-tab="groups" aria-label="Grupos" ${tab === 'groups' ? 'aria-current="page"' : ''}>${icon('ti-users-group')}</button>
            <button class="${tab === 'profile' ? 'on' : ''}" data-tab="profile" aria-label="Perfil" ${tab === 'profile' ? 'aria-current="page"' : ''}>${icon('ti-user-circle')}</button>
          </div>
        </nav>`;

      root.querySelectorAll<HTMLElement>('[data-group]').forEach((el) =>
        el.addEventListener('click', () => go(`/grupo/${el.dataset.group}`)),
      );
      root.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) =>
        el.addEventListener('click', () => {
          tab = el.dataset.tab as Tab;
          void renderHome(root, ctx);
        }),
      );
      const actions: Record<string, () => void> = {
        settings: () => go('/ajustes'),
        'edit-profile': () => go('/perfil'),
        create: () => go('/crear'),
        join: () => go('/unirse'),
      };
      root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) =>
        el.addEventListener('click', () => actions[el.dataset.action!]()),
      );
    },
    SHELL,
  );
}
