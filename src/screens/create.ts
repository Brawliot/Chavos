import { api, errorText, type ChangeHour, type GameMode } from '../api';
import { CHANGE_HOURS, GROUP_COLORS } from '../constants';
import { GAMES } from '../games/registry';
import { go } from '../router';
import { bindBack, busy, esc, icon, toast, topbar } from '../ui';

// Recorta la foto en cuadrado y la reduce a 256 px para no llenar el almacenamiento
function shrinkPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 256;
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      canvas.getContext('2d')!.drawImage(
        img,
        (img.width - side) / 2,
        (img.height - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('imagen no válida'));
    };
    img.src = url;
  });
}

export function renderCreate(root: HTMLElement): void {
  // Desde aquí se crea el grupo y se pasa directamente a invitar
  let color = Math.floor(Math.random() * GROUP_COLORS.length);
  let mode: GameMode = 'random';
  let gameId: string | null = null;
  let changeHour: ChangeHour = 0;
  let photo: string | null = null;

  root.innerHTML = `
    ${topbar('Nuevo grupo', '/')}
    <main class="form-page">
      <form class="form" novalidate>
        <div class="photo-row">
          <label class="photo-pick" data-photo aria-label="Foto del grupo (opcional)">
            <input type="file" accept="image/*" hidden />
            <span data-photo-inner></span>
          </label>
          <div style="flex:1;min-width:0">
            <label class="field" style="margin:0">
              <span>Nombre del grupo</span>
              <input name="name" maxlength="30" placeholder="los del pueblo" autocomplete="off" />
              <small class="error" data-error="name"></small>
            </label>
          </div>
        </div>
        <button type="button" class="link-btn" data-action="remove-photo" hidden>Quitar foto</button>

        <div class="field">
          <span>Color</span>
          <div class="swatches" role="radiogroup" aria-label="Color del grupo">
            ${GROUP_COLORS.map(
              ([bg, fg], i) =>
                `<button type="button" role="radio" class="swatch" data-color="${i}" style="background:${bg};color:${fg}" aria-label="Color ${i + 1}">${icon('ti-check')}</button>`,
            ).join('')}
          </div>
        </div>

        <div class="field">
          <span>Juego</span>
          <div class="mode-grid">
            <button type="button" class="mode" data-mode="random">
              ${icon('ti-dice-5')}<b>Al azar</b><small>Cada día toca uno distinto</small>
            </button>
            <button type="button" class="mode" data-mode="fixed">
              ${icon('ti-target-arrow')}<b>Decidido</b><small>Siempre el mismo juego</small>
            </button>
          </div>
        </div>

        <div class="field" data-games hidden>
          <span>¿A qué vais a jugar?</span>
          <div class="game-grid">
            ${GAMES.map(
              (g) =>
                `<button type="button" class="game-pick" data-game="${g.id}"><span style="background:${g.color}">${icon(g.icon)}</span>${esc(g.name)}</button>`,
            ).join('')}
          </div>
          <small class="error" data-error="game"></small>
        </div>

        <div class="field">
          <span>¿Cuándo cambia el juego?</span>
          <div class="hour-grid" role="radiogroup" aria-label="Hora de cambio">
            ${CHANGE_HOURS.map(
              (h) =>
                `<button type="button" role="radio" class="mode hour" data-hour="${h.hour}">${icon(h.icon)}<b>${h.label}</b><small>${String(h.hour).padStart(2, '0')}:00</small></button>`,
            ).join('')}
          </div>
        </div>

        <small class="error" data-error="form"></small>
        <button class="btn btn-primary" type="submit">Crear grupo</button>
      </form>
    </main>`;

  const form = root.querySelector('form')!;
  const nameInput = form.querySelector<HTMLInputElement>('[name="name"]')!;
  const photoPick = root.querySelector<HTMLElement>('[data-photo]')!;
  const photoInner = root.querySelector<HTMLElement>('[data-photo-inner]')!;
  const fileInput = photoPick.querySelector<HTMLInputElement>('input')!;
  const removePhoto = root.querySelector<HTMLElement>('[data-action="remove-photo"]')!;
  const gamesBox = root.querySelector<HTMLElement>('[data-games]')!;
  const err = (name: string, text: string) => {
    root.querySelector<HTMLElement>(`[data-error="${name}"]`)!.textContent = text;
  };

  function paint(): void {
    const [bg, fg] = GROUP_COLORS[color];
    photoPick.style.background = bg;
    photoPick.style.color = fg;
    photoInner.innerHTML = photo
      ? `<img src="${photo}" alt="" />`
      : `${icon('ti-camera-plus')}<small>Foto</small>`;
    removePhoto.hidden = !photo;
    root.querySelectorAll<HTMLElement>('[data-color]').forEach((el) => {
      const on = Number(el.dataset.color) === color;
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', String(on));
    });
    root.querySelectorAll<HTMLElement>('[data-mode]').forEach((el) =>
      el.classList.toggle('on', el.dataset.mode === mode),
    );
    gamesBox.hidden = mode !== 'fixed';
    root.querySelectorAll<HTMLElement>('[data-hour]').forEach((el) => {
      const on = Number(el.dataset.hour) === changeHour;
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', String(on));
    });
    root.querySelectorAll<HTMLElement>('[data-game]').forEach((el) =>
      el.classList.toggle('on', el.dataset.game === gameId),
    );
  }

  bindBack(root);
  root.querySelectorAll<HTMLElement>('[data-color]').forEach((el) =>
    el.addEventListener('click', () => {
      color = Number(el.dataset.color);
      paint();
    }),
  );
  root.querySelectorAll<HTMLElement>('[data-mode]').forEach((el) =>
    el.addEventListener('click', () => {
      mode = el.dataset.mode as GameMode;
      err('game', '');
      paint();
    }),
  );
  root.querySelectorAll<HTMLElement>('[data-game]').forEach((el) =>
    el.addEventListener('click', () => {
      gameId = el.dataset.game!;
      err('game', '');
      paint();
    }),
  );
  root.querySelectorAll<HTMLElement>('[data-hour]').forEach((el) =>
    el.addEventListener('click', () => {
      changeHour = Number(el.dataset.hour) as ChangeHour;
      paint();
    }),
  );
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      photo = await shrinkPhoto(file);
      paint();
    } catch {
      toast('No se ha podido abrir esa imagen');
    }
  });
  removePhoto.addEventListener('click', () => {
    photo = null;
    paint();
  });
  nameInput.addEventListener('input', () => err('name', ''));

  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    let ok = true;
    if (name.length < 2) {
      err('name', 'Ponle un nombre al grupo');
      ok = false;
    }
    if (mode === 'fixed' && !gameId) {
      err('game', 'Elige un juego');
      ok = false;
    }
    if (!ok) return;
    try {
      const id = await busy(submit, () => api.createGroup({ name, color, photo, mode, gameId, changeHour }));
      go(`/grupo/${id}/invitar?nuevo`);
    } catch (ex) {
      err('form', errorText(ex));
    }
  });

  paint();
}
