import { api, errorText, type Settings } from '../api';
import { APP_VERSION } from '../constants';
import { disablePush, enablePush, pushEnabledHere, pushSupport } from '../push';
import { go } from '../router';
import { me, setSession } from '../session';
import { bindBack, busy, esc, icon, toast, topbar, withData, type ScreenCtx } from '../ui';

const SHELL = topbar('Ajustes', '/');

function toggle(key: keyof Settings, label: string, hint: string, on: boolean, disabled: boolean): string {
  return `
    <label class="setting">
      <div><b>${esc(label)}</b><small>${esc(hint)}</small></div>
      <input type="checkbox" role="switch" class="switch" data-setting="${key}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
    </label>`;
}

function pushNote(): string {
  switch (pushSupport()) {
    case 'install':
      return 'En iPhone, primero añade chavales a la pantalla de inicio: botón Compartir y "Añadir a pantalla de inicio". Luego ábrela desde ahí.';
    case 'denied':
      return 'Has bloqueado los avisos. Actívalos en los ajustes del navegador para esta web.';
    case 'unsupported':
      return 'Este navegador no permite avisos.';
    default:
      return '';
  }
}

export function renderSettings(root: HTMLElement, ctx: ScreenCtx) {
  return withData(
    root,
    ctx,
    () => Promise.all([api.settings(), pushEnabledHere()]),
    ([settings, here]) => {
      const note = pushNote();
      const canPush = note === '';
      root.innerHTML = `
        ${SHELL}
        <main class="form-page settings">
          <div class="section-title" style="margin-top:4px">Avisos</div>
          <div class="card-list">
            ${toggle('notifyNewGame', 'Juego nuevo', 'Cuando cambia el juego del día en tus grupos', settings.notifyNewGame && here, !canPush)}
            ${toggle('notifyOvertaken', 'Te han superado', 'Cuando alguien te adelanta en el ranking de hoy', settings.notifyOvertaken && here, !canPush)}
          </div>
          ${note ? `<p class="hint" style="text-align:left">${icon('ti-info-circle')} ${esc(note)}</p>` : ''}
          <small class="error" role="alert" data-error="push" style="display:block"></small>

          <div class="section-title">Privacidad</div>
          <div class="card-list">
            <button class="setting" data-action="privacy">
              <div><b>Política de privacidad</b><small>Qué guardamos y quién lo ve</small></div>${icon('ti-chevron-right')}
            </button>
            <button class="setting" data-action="legal">
              <div><b>Aviso legal</b><small>Normas de uso y contacto</small></div>${icon('ti-chevron-right')}
            </button>
          </div>

          <div class="section-title">Cuenta</div>
          <div class="card-list">
            <button class="setting" data-action="profile">
              <div><b>Editar perfil</b><small>${esc(me().username)}</small></div>${icon('ti-chevron-right')}
            </button>
          </div>
          <button class="btn btn-danger" data-action="delete" style="margin-top:14px">${icon('ti-trash')} Borrar cuenta</button>

          <p class="hint" style="margin-top:28px">chavales ${esc(APP_VERSION)}</p>
        </main>

        <div class="sheet-backdrop" data-confirm hidden>
          <div class="sheet" role="alertdialog" aria-label="Borrar cuenta">
            <div class="sheet-title" style="margin-top:0">¿Borrar tu cuenta?</div>
            <p class="sheet-text">Saldrás de todos tus grupos y se borrarán tus gemas, partidas y mensajes. No se puede deshacer.</p>
            <button class="btn btn-danger" data-action="confirm-delete">Borrar mi cuenta</button>
            <button class="btn btn-secondary" data-action="cancel" style="margin-top:10px">Cancelar</button>
            <small class="error" role="alert" data-error="delete" style="display:block;margin-top:10px"></small>
          </div>
        </div>`;
      bindBack(root);

      // Avisos: lo que eliges se guarda en tu cuenta; si activas alguno, este móvil se suscribe
      const inputs = [...root.querySelectorAll<HTMLInputElement>('[data-setting]')];
      const pushErr = root.querySelector<HTMLElement>('[data-error="push"]')!;
      inputs.forEach((input) =>
        input.addEventListener('change', async () => {
          pushErr.textContent = '';
          const next: Settings = {
            notifyNewGame: inputs[0].checked,
            notifyOvertaken: inputs[1].checked,
          };
          inputs.forEach((i) => (i.disabled = true));
          try {
            if (input.checked && !(await pushEnabledHere())) {
              if (!(await enablePush())) {
                input.checked = false;
                pushErr.textContent = 'Sin permiso no podemos avisarte.';
                return;
              }
            }
            await api.updateSettings(next);
            if (!next.notifyNewGame && !next.notifyOvertaken) await disablePush();
            toast('Guardado');
          } catch (e) {
            input.checked = !input.checked;
            pushErr.textContent = errorText(e);
          } finally {
            inputs.forEach((i) => (i.disabled = false));
          }
        }),
      );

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
      const delBtn = root.querySelector<HTMLButtonElement>('[data-action="confirm-delete"]')!;
      const actions: Record<string, () => void> = {
        profile: () => go('/perfil?desde=ajustes'),
        privacy: () => go('/privacidad?desde=ajustes'),
        legal: () => go('/aviso-legal?desde=ajustes'),
        delete: open,
        cancel: close,
        'confirm-delete': async () => {
          try {
            await busy(delBtn, async () => {
              await disablePush().catch(() => {});
              await api.deleteAccount();
            });
            setSession(null);
            toast('Cuenta borrada');
            go('/');
          } catch (e) {
            root.querySelector<HTMLElement>('[data-error="delete"]')!.textContent = errorText(e);
          }
        },
      };
      root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) =>
        el.addEventListener('click', () => actions[el.dataset.action!]()),
      );
    },
    SHELL,
  );
}
