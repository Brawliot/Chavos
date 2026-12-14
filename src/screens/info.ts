import { api, errorText } from '../api';
import { CHANGE_HOURS } from '../constants';
import { gameMeta } from '../games/registry';
import { go } from '../router';
import { me } from '../session';
import { avatar, bindBack, busy, esc, groupBadge, icon, toast, topbar, withData, type ScreenCtx } from '../ui';

// Información del grupo: miembros con sus gemas, invitar y salir del grupo
export function renderInfo(root: HTMLElement, ctx: ScreenCtx, id: string) {
  const shell = topbar('Grupo', `/grupo/${id}`);
  return withData(
    root,
    ctx,
    () => api.groupState(id),
    (g) => {
      const hour = CHANGE_HOURS.find((h) => h.hour === g.changeHour);
      root.innerHTML = `
        ${shell}
        <main class="form-page">
          <div style="text-align:center">
            ${groupBadge(g, 84)}
            <h2 style="margin:12px 0 2px">${esc(g.name)}</h2>
            <p class="hint" style="margin:0">
              ${g.mode === 'random' ? 'Juego al azar cada día' : esc(gameMeta(g.gameId).name)}
              · cambia ${hour ? `por la ${hour.label.toLowerCase()} (${String(hour.hour).padStart(2, '0')}:00)` : ''}
            </p>
          </div>

          <div class="section-title">${g.members.length} ${g.members.length === 1 ? 'miembro' : 'miembros'}</div>
          <div class="member-list">
            ${g.members
              .map(
                (m) => `
                  <div class="member ${m.id === me().id ? 'me' : ''}">
                    <span class="pos">#${m.rank}</span>
                    ${avatar(m, 40)}
                    <span class="who">${esc(m.username)}${m.id === me().id ? ' <small>(tú)</small>' : ''}</span>
                    <span class="pill small pill-gems">${m.gems} ${icon('ti-diamond')}</span>
                  </div>`,
              )
              .join('')}
          </div>

          <button class="btn btn-secondary" data-action="invite" style="margin-top:16px">${icon('ti-user-plus')} Invitar amigos</button>
          <button class="btn btn-danger" data-action="leave" style="margin-top:10px">${icon('ti-logout')} Salir del grupo</button>
        </main>

        <div class="sheet-backdrop" data-confirm hidden>
          <div class="sheet" role="alertdialog" aria-label="Salir del grupo">
            <div class="sheet-title" style="margin-top:0">¿Salir de ${esc(g.name)}?</div>
            <p class="sheet-text">${
              g.members.length === 1
                ? 'Eres el único miembro: el grupo se borrará.'
                : 'Perderás tus gemas y tu puesto en este grupo. Para volver necesitarás el código.'
            }</p>
            <button class="btn btn-danger" data-action="confirm-leave">Salir del grupo</button>
            <button class="btn btn-secondary" data-action="cancel" style="margin-top:10px">Cancelar</button>
            <small class="error" data-error style="display:block;margin-top:10px"></small>
          </div>
        </div>`;
      bindBack(root);

      const confirm = root.querySelector<HTMLElement>('[data-confirm]')!;
      const open = () => {
        confirm.hidden = false;
        requestAnimationFrame(() => confirm.classList.add('open'));
      };
      const close = () => {
        confirm.classList.remove('open');
        setTimeout(() => (confirm.hidden = true), 200);
      };
      confirm.addEventListener('click', (e) => {
        if (e.target === confirm) close();
      });

      const leaveBtn = root.querySelector<HTMLButtonElement>('[data-action="confirm-leave"]')!;
      const actions: Record<string, () => void> = {
        invite: () => go(`/grupo/${id}/invitar`),
        leave: open,
        cancel: close,
        'confirm-leave': async () => {
          try {
            await busy(leaveBtn, () => api.leave(id));
            toast(`Has salido de ${g.name}`);
            go('/');
          } catch (e) {
            root.querySelector<HTMLElement>('[data-error]')!.textContent = errorText(e);
          }
        },
      };
      root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) =>
        el.addEventListener('click', () => actions[el.dataset.action!]()),
      );
    },
    shell,
  );
}
