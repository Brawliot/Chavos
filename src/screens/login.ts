import { api, errorCode, errorText } from '../api';
import { setSession } from '../session';
import { busy, icon } from '../ui';

const PREFIXES = ['+34', '+33', '+351', '+44', '+49', '+39', '+1', '+52', '+54'];

function validPhone(prefix: string, digits: string): boolean {
  if (prefix === '+34') return /^[6789]\d{8}$/.test(digits);
  return /^\d{6,14}$/.test(digits);
}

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
          <span>Número de teléfono</span>
          <div class="phone">
            <select name="prefix" aria-label="Prefijo">${PREFIXES.map((p) => `<option>${p}</option>`).join('')}</select>
            <input name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="612 345 678" />
          </div>
          <small class="error" data-error="phone"></small>
        </label>
        <label class="field">
          <span>Nombre de usuario</span>
          <input name="username" autocomplete="nickname" placeholder="alcoholibri" maxlength="20" />
          <small class="error" data-error="username"></small>
        </label>
        <small class="error" data-error="form"></small>
        <button class="btn btn-primary" type="submit">Entrar ${icon('ti-arrow-right')}</button>
        <p class="hint">Tu número no lo ve nadie más.</p>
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
    const prefix = String(data.get('prefix'));
    const digits = String(data.get('phone')).replace(/[\s\-()]/g, '');
    const username = String(data.get('username')).trim();

    let ok = true;
    if (!validPhone(prefix, digits)) {
      err('phone', 'Ese número no parece válido');
      ok = false;
    }
    const userError = validUsername(username);
    if (userError) {
      err('username', userError);
      ok = false;
    }
    if (!ok) return;

    try {
      const profile = await busy(submit, () => api.register(prefix + digits, username));
      setSession(profile);
      onDone();
    } catch (ex) {
      if (errorCode(ex) === 'username_taken') err('username', errorText(ex));
      else err('form', errorText(ex));
    }
  });
}
