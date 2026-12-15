import { api, errorCode, errorText } from '../api';
import { AVATAR_COLORS } from '../constants';
import { go } from '../router';
import { me, setSession } from '../session';
import { avatar, bindBack, busy, esc, icon, shrinkPhoto, toast, topbar, type ScreenCtx } from '../ui';
import { validUsername } from './login';

// Editar perfil: foto, nombre y color del avatar
export function renderProfileEdit(root: HTMLElement, ctx: ScreenCtx) {
  const back = ctx.params.get('desde') === 'ajustes' ? '/ajustes' : '/';
  let color = me().color;
  let photo = me().photo;
  let photoChanged = false;
  root.innerHTML = `
    ${topbar('Editar perfil', back)}
    <main class="form-page">
      <div class="profile-preview" data-preview>${avatar(me(), 96)}</div>
      <div class="photo-actions">
        <label class="link-btn" data-pick>
          ${icon('ti-camera')} <span data-pick-text></span>
          <input type="file" accept="image/*" hidden />
        </label>
        <button type="button" class="link-btn" data-remove-photo>Quitar foto</button>
      </div>
      <small class="error" role="alert" data-error="photo" style="text-align:center"></small>
      <form class="form" novalidate>
        <label class="field">
          <span>Nombre de usuario</span>
          <input name="username" autocomplete="nickname" maxlength="20" value="${esc(me().username)}" />
          <small class="error" role="alert" data-error="username"></small>
        </label>
        <div class="field">
          <span>Color</span>
          <div class="swatches" role="radiogroup" aria-label="Color del avatar">
            ${AVATAR_COLORS.map(
              ([bg, fg], i) =>
                `<button type="button" role="radio" class="swatch" data-color="${i}" style="background:${bg};color:${fg}" aria-label="Color ${i + 1}">${icon('ti-check')}</button>`,
            ).join('')}
          </div>
        </div>
        <small class="error" role="alert" data-error="form"></small>
        <button class="btn btn-primary" type="submit">Guardar</button>
      </form>
    </main>`;
  bindBack(root);

  const form = root.querySelector('form')!;
  const input = form.querySelector<HTMLInputElement>('[name="username"]')!;
  const preview = root.querySelector<HTMLElement>('[data-preview]')!;
  const err = (name: string, text: string) => {
    root.querySelector<HTMLElement>(`[data-error="${name}"]`)!.textContent = text;
  };
  const paint = () => {
    preview.innerHTML = avatar({ username: input.value.trim() || me().username, color, photo }, 96);
    root.querySelector<HTMLElement>('[data-pick-text]')!.textContent = photo ? 'Cambiar foto' : 'Poner foto';
    root.querySelector<HTMLElement>('[data-remove-photo]')!.hidden = !photo;
    root.querySelectorAll<HTMLElement>('[data-color]').forEach((el) => {
      const on = Number(el.dataset.color) === color;
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', String(on));
    });
  };
  paint();
  root.querySelectorAll<HTMLElement>('[data-color]').forEach((el) =>
    el.addEventListener('click', () => {
      color = Number(el.dataset.color);
      paint();
    }),
  );
  const file = root.querySelector<HTMLInputElement>('[data-pick] input')!;
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    err('photo', '');
    try {
      photo = await shrinkPhoto(f, 128);
      photoChanged = true;
      paint();
    } catch {
      err('photo', 'No se ha podido leer esa imagen. Prueba con otra.');
    }
  });
  root.querySelector('[data-remove-photo]')!.addEventListener('click', () => {
    photo = null;
    photoChanged = true;
    paint();
  });
  input.addEventListener('input', () => {
    err('username', '');
    paint();
  });

  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err('form', '');
    const name = input.value.trim();
    const problem = validUsername(name);
    if (problem) {
      err('username', problem);
      return;
    }
    try {
      const profile = await busy(submit, () => api.updateProfile(name, color, photoChanged ? photo : undefined));
      setSession(profile);
      toast('Perfil guardado');
      go(back);
    } catch (ex) {
      if (errorCode(ex) === 'username_taken') err('username', errorText(ex));
      else err('form', errorText(ex));
    }
  });
}
