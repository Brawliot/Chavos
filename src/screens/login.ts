import { api, errorCode, errorText } from '../api';
import { setSession } from '../session';
import { LEGAL } from '../legal';
import { busy, icon } from '../ui';

export function validUsername(name: string): string | null {
  if (name.length < 3) return 'Mínimo 3 caracteres';
  if (name.length > 20) return 'Máximo 20 caracteres';
  if (!/^[\p{L}\d_.]+$/u.test(name)) return 'Solo letras, números, _ y .';
  return null;
}

export function renderLogin(root: HTMLElement, onDone: () => void): void {
  root.innerHTML = `
    <main class="form-page login">
      <div class="login-hero">
        <div class="home-title" style="font-size:44px">chavales</div>
        <p>Un juego al día con tus amigos</p>
      </div>
      <form class="form" novalidate>
        <label class="field">
          <span>Nombre de usuario</span>
          <input name="username" autocomplete="nickname" placeholder="alcoholibri" maxlength="20" />
          <small class="error" role="alert" data-error="username"></small>
        </label>
        <label class="check">
          <input type="checkbox" name="age" />
          <span>Tengo ${LEGAL.minAge} años o más y acepto la <a href="#/privacidad">política de privacidad</a> y el <a href="#/aviso-legal">aviso legal</a>.</span>
        </label>
        <small class="error" role="alert" data-error="age"></small>
        <small class="error" role="alert" data-error="form"></small>
        <button class="btn btn-primary" type="submit">Entrar ${icon('ti-arrow-right')}</button>
        <p class="hint">Solo te pedimos un nombre. Lo verán los miembros de tus grupos.</p>
      </form>
    </main>`;

  const form = root.querySelector('form')!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const err = (name: string, text: string) => {
    root.querySelector<HTMLElement>(`[data-error="${name}"]`)!.textContent = text;
  };
  form.addEventListener('input', (e) => {
    err((e.target as HTMLInputElement).name, '');
    err('form', '');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const username = String(data.get('username')).trim();

    let ok = true;
    const userError = validUsername(username);
    if (userError) {
      err('username', userError);
      ok = false;
    }
    if (!data.get('age')) {
      err('age', `Para usar chavales tienes que tener ${LEGAL.minAge} años o más y aceptar las condiciones.`);
      ok = false;
    }
    if (!ok) return;

    try {
      const profile = await busy(submit, () => api.register(username));
      setSession(profile);
      onDone();
    } catch (ex) {
      if (errorCode(ex) === 'username_taken') err('username', errorText(ex));
      else err('form', errorText(ex));
    }
  });
}
