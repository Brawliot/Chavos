import { api, errorText, type GroupPreview } from '../api';
import { gameMeta } from '../games/registry';
import { go } from '../router';
import { avatar, bindBack, busy, esc, groupBadge, icon, toast, topbar, withData, type ScreenCtx } from '../ui';

// Acepta el código suelto o un enlace de invitación entero
function extractCode(text: string): string {
  const fromLink = text.match(/unirse\/([A-Za-z0-9]{6})/);
  return (fromLink ? fromLink[1] : text).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

const SHELL = topbar('Unirse a un grupo', '/');

function previewHtml(g: GroupPreview): string {
  return `
    <div class="join-card">
      ${groupBadge(g, 84)}
      <div class="group-name" style="margin-top:12px">${esc(g.name)}</div>
      <div class="group-game">${g.mode === 'random' || !g.fixedGame ? 'Juego al azar cada día' : esc(gameMeta(g.fixedGame).name)}</div>
      <div class="stack" style="justify-content:center;margin-top:14px">${g.members.map((m) => avatar(m, 34)).join('')}</div>
      <div style="color:var(--muted);font-size:14px;margin-top:6px">${g.memberCount} ${g.memberCount === 1 ? 'miembro' : 'miembros'}</div>
    </div>
    <small class="error" role="alert" data-error="join" style="display:block;text-align:center;margin-top:12px"></small>
    ${
      g.isMember
        ? `<p class="hint" style="margin-top:20px">Ya estás en este grupo</p>
           <button class="btn btn-primary" data-action="open">Abrir grupo</button>`
        : g.isBanned
          ? `<p class="hint" style="margin-top:20px">${icon('ti-ban')} Te echaron de este grupo. Solo quien lo administra puede dejarte volver.</p>`
        : `<button class="btn btn-primary" data-action="join" style="margin-top:20px">Unirme al grupo</button>`
    }`;
}

function renderPreview(root: HTMLElement, ctx: ScreenCtx, code: string) {
  return withData(
    root,
    ctx,
    () => api.preview(code),
    (g) => {
      if (!g) {
        renderCodeForm(root, code, 'No hay ningún grupo con ese código');
        return;
      }
      root.innerHTML = `${SHELL}<main class="form-page">${previewHtml(g)}</main>`;
      bindBack(root);
      root.querySelector('[data-action="open"]')?.addEventListener('click', () => go(`/grupo/${g.id}`));
      const joinBtn = root.querySelector<HTMLButtonElement>('[data-action="join"]');
      joinBtn?.addEventListener('click', async () => {
        try {
          const id = await busy(joinBtn, () => api.join(g.code));
          toast(`Te has unido a ${g.name}`);
          go(`/grupo/${id}`);
        } catch (e) {
          root.querySelector<HTMLElement>('[data-error="join"]')!.textContent = errorText(e);
        }
      });
    },
    SHELL,
  );
}

function renderCodeForm(root: HTMLElement, code = '', error = ''): void {
  root.innerHTML = `
    ${SHELL}
    <main class="form-page">
      <form class="form" novalidate>
        <p class="hint" style="text-align:left;margin:0">Pide a alguien del grupo el código o el enlace de invitación.</p>
        <label class="field">
          <span>Código o enlace</span>
          <input name="code" class="code-input" placeholder="ABC123" autocomplete="off" autocapitalize="characters" value="${esc(code)}" />
          <small class="error" role="alert" data-error="code">${esc(error)}</small>
        </label>
        <button class="btn btn-primary" type="submit">Buscar grupo</button>
      </form>
    </main>`;
  bindBack(root);
  const form = root.querySelector('form')!;
  const input = form.querySelector<HTMLInputElement>('input')!;
  const err = root.querySelector<HTMLElement>('[data-error="code"]')!;
  input.addEventListener('input', () => (err.textContent = ''));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const c = extractCode(input.value);
    if (c.length !== 6) {
      err.textContent = 'El código tiene 6 caracteres';
      return;
    }
    go(`/unirse/${c}`);
  });
  if (!code) input.focus();
}

export function renderJoin(root: HTMLElement, ctx: ScreenCtx, code?: string) {
  if (code) return renderPreview(root, ctx, code.toUpperCase());
  renderCodeForm(root);
}
