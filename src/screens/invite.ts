import { api } from '../api';
import { go } from '../router';
import { bindBack, esc, groupBadge, icon, toast, topbar, withData, type ScreenCtx } from '../ui';

async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copiado`);
  } catch {
    toast('No se ha podido copiar');
  }
}

export function renderInvite(root: HTMLElement, ctx: ScreenCtx, id: string) {
  const justCreated = ctx.params.has('nuevo');
  const shell = topbar('Invitar', justCreated ? '/' : `/grupo/${id}`, justCreated ? 'ti-x' : 'ti-arrow-left');

  return withData(
    root,
    ctx,
    () => api.groupState(id),
    (g) => {
      const link = api.inviteLink(g.code);
      const message = `Únete a mi grupo "${g.name}" en chavales: ${link} (código ${g.code})`;

      root.innerHTML = `
        ${shell}
        <main class="form-page" style="text-align:center">
          ${groupBadge(g, 84)}
          <h2 style="margin:14px 0 4px">${justCreated ? 'Grupo creado' : 'Invita a tus amigos'}</h2>
          <p class="hint" style="margin:0 0 22px">${
            justCreated
              ? `Ahora invita a la gente a <b>${esc(g.name)}</b>.`
              : `Comparte el código o el enlace de <b>${esc(g.name)}</b>.`
          }</p>

          <div class="code-box">
            <small>Código del grupo</small>
            <div class="code">${esc(g.code)}</div>
            <button class="pill pill-attempts" data-action="copy-code">${icon('ti-copy')} Copiar código</button>
          </div>

          <div class="link-box">
            <span>${esc(link)}</span>
            <button class="icon-btn" data-action="copy-link" aria-label="Copiar enlace">${icon('ti-copy')}</button>
          </div>

          <button class="btn btn-primary" data-action="share" style="margin-top:20px">${icon('ti-share')} Compartir enlace</button>
          <button class="btn btn-secondary" data-action="open" style="margin-top:10px">Ir al grupo</button>
        </main>`;
      bindBack(root);

      const actions: Record<string, () => void> = {
        open: () => go(`/grupo/${g.id}`),
        'copy-code': () => void copy(g.code, 'Código'),
        'copy-link': () => void copy(link, 'Enlace'),
        share: async () => {
          if (navigator.share) {
            try {
              await navigator.share({ title: g.name, text: message, url: link });
            } catch {
              // el usuario canceló
            }
          } else {
            void copy(message, 'Mensaje de invitación');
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
