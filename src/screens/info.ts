import { api, errorText, type GroupState, type Member } from '../api';
import { CHANGE_HOURS } from '../constants';
import { gameMeta } from '../games/registry';
import { go } from '../router';
import { me } from '../session';
import { avatar, bindBack, busy, esc, groupBadge, icon, toast, topbar, withData, type ScreenCtx } from '../ui';

function memberRow(m: Member, g: GroupState, iAmAdmin: boolean): string {
  const mine = m.id === me().id;
  return `
    <div class="member ${mine ? 'me' : ''}">
      <span class="pos">#${m.rank}</span>
      ${avatar(m, 40)}
      <span class="who">${esc(m.username)}${mine ? ' <small>(tú)</small>' : ''}${
        m.id === g.adminId ? ` <span class="pill small pill-admin">${icon('ti-shield')} Admin</span>` : ''
      }</span>
      <span class="pill small pill-gems">${m.gems} ${icon('ti-diamond')}</span>
      ${
        iAmAdmin && !mine
          ? `<button class="icon-btn small kick-btn" data-kick="${esc(m.id)}" aria-label="Echar a ${esc(m.username)}">${icon('ti-user-minus')}</button>`
          : ''
      }
    </div>`;
}

/** Quién pasaría a administrar si se va el administrador actual: el más antiguo de los demás */
function successor(g: GroupState): string | null {
  // members viene ordenado por gemas, no por antigüedad; el servidor elige al más antiguo
  return g.members.length > 1 ? 'el miembro más antiguo' : null;
}

// Información del grupo: miembros con sus gemas, invitar, echar gente (admin) y salir del grupo
export function renderInfo(root: HTMLElement, ctx: ScreenCtx, id: string) {
  const shell = topbar('Grupo', `/grupo/${id}`);
  return withData(
    root,
    ctx,
    () => api.groupState(id),
    (g) => {
      const hour = CHANGE_HOURS.find((h) => h.hour === g.changeHour);
      const iAmAdmin = g.adminId === me().id;
      const admin = g.members.find((m) => m.id === g.adminId);
      const next = successor(g);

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
            ${
              admin
                ? `<p class="hint" style="margin:6px 0 0">${icon('ti-shield')} ${iAmAdmin ? 'Tú administras este grupo' : `Lo administra ${esc(admin.username)}`}</p>`
                : ''
            }
          </div>

          <div class="section-title">${g.members.length} ${g.members.length === 1 ? 'miembro' : 'miembros'}</div>
          <div class="member-list">${g.members.map((m) => memberRow(m, g, iAmAdmin)).join('')}</div>

          ${
            iAmAdmin && g.banned.length
              ? `<div class="section-title">Expulsados</div>
                 <div class="member-list">${g.banned
                   .map(
                     (b) => `
                       <div class="member">
                         ${avatar(b, 40)}
                         <span class="who">${esc(b.username)}</span>
                         <button class="pill small pill-attempts" data-unban="${esc(b.id)}">Dejar volver</button>
                       </div>`,
                   )
                   .join('')}</div>
                 <p class="hint" style="text-align:left">Si le dejas volver, tendrá que entrar otra vez con el código.</p>`
              : ''
          }

          <button class="btn btn-secondary" data-action="invite" style="margin-top:16px">${icon('ti-user-plus')} Invitar amigos</button>
          <button class="btn btn-danger" data-action="leave" style="margin-top:10px">${icon('ti-logout')} Salir del grupo</button>
        </main>

        <div class="sheet-backdrop" data-sheet hidden>
          <div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="sheet-title">
            <div class="sheet-title" id="sheet-title" style="margin-top:0" data-sheet-title></div>
            <p class="sheet-text" data-sheet-text></p>
            <button class="btn btn-danger" data-action="confirm"></button>
            <button class="btn btn-secondary" data-action="cancel" style="margin-top:10px">Cancelar</button>
            <small class="error" role="alert" data-error style="display:block;margin-top:10px"></small>
          </div>
        </div>`;
      bindBack(root);

      // Un único aviso de confirmación para salir y para echar
      const sheet = root.querySelector<HTMLElement>('[data-sheet]')!;
      const confirmBtn = root.querySelector<HTMLButtonElement>('[data-action="confirm"]')!;
      const errorEl = root.querySelector<HTMLElement>('[data-error]')!;
      let onConfirm: () => Promise<void> = async () => {};
      const open = (title: string, text: string, button: string, action: () => Promise<void>) => {
        root.querySelector('[data-sheet-title]')!.textContent = title;
        root.querySelector('[data-sheet-text]')!.textContent = text;
        confirmBtn.textContent = button;
        errorEl.textContent = '';
        onConfirm = action;
        returnFocus = document.activeElement as HTMLElement | null;
        sheet.hidden = false;
        requestAnimationFrame(() => {
          sheet.classList.add('open');
          confirmBtn.focus();
        });
      };
      let returnFocus: HTMLElement | null = null;
      const close = () => {
        sheet.classList.remove('open');
        setTimeout(() => {
          sheet.hidden = true;
          if (returnFocus?.isConnected) returnFocus.focus();
        }, 200);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && !sheet.hidden) close();
      };
      document.addEventListener('keydown', onKey);
      sheet.addEventListener('click', (e) => {
        if (e.target === sheet) close();
      });

      const leaveText =
        g.members.length === 1
          ? 'Eres el único miembro: el grupo se borrará.'
          : `Perderás tus gemas y tu puesto en este grupo. Para volver necesitarás el código.${
              iAmAdmin && next ? ` Pasará a administrarlo ${next}.` : ''
            }`;

      const actions: Record<string, () => void> = {
        invite: () => go(`/grupo/${id}/invitar`),
        leave: () =>
          open(`¿Salir de ${g.name}?`, leaveText, 'Salir del grupo', async () => {
            await api.leave(id);
            toast(`Has salido de ${g.name}`);
            go('/');
          }),
        cancel: close,
        confirm: async () => {
          try {
            await busy(confirmBtn, onConfirm);
          } catch (e) {
            errorEl.textContent = errorText(e);
          }
        },
      };
      root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) =>
        el.addEventListener('click', () => actions[el.dataset.action!]()),
      );

      root.querySelectorAll<HTMLElement>('[data-kick]').forEach((el) =>
        el.addEventListener('click', () => {
          const m = g.members.find((x) => x.id === el.dataset.kick)!;
          open(
            `¿Echar a ${m.username}?`,
            'Saldrá del grupo, su partida de hoy dejará de contar y no podrá volver a entrar con el código, salvo que le dejes volver.',
            'Echar del grupo',
            async () => {
              await api.kick(id, m.id);
              toast(`${m.username} ya no está en el grupo`);
              go(`/grupo/${id}/info`);
            },
          );
        }),
      );

      root.querySelectorAll<HTMLButtonElement>('[data-unban]').forEach((el) =>
        el.addEventListener('click', async () => {
          try {
            await busy(el, () => api.unban(id, el.dataset.unban!));
            toast('Ya puede volver con el código');
            go(`/grupo/${id}/info`);
          } catch (e) {
            toast(errorText(e));
          }
        }),
      );

      return () => document.removeEventListener('keydown', onKey);
    },
    shell,
  );
}
