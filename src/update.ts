// Versión nueva disponible.
// Cada compilación tiene un número (__BUILD_ID__) que también se publica en /version.json.
// Si la app lleva tiempo abierta (o instalada en segundo plano) y el número publicado cambia,
// se ofrece actualizar. El service worker también se registra con ese número para que se renueve
// y borre las copias de la versión anterior.

declare const __BUILD_ID__: string;

export const BUILD_ID = __BUILD_ID__;

/** Dirección del service worker: en desarrollo solo para avisos; en producción, una por versión */
export function serviceWorkerUrl(): string {
  return import.meta.env.DEV ? '/sw.js?dev' : `/sw.js?v=${BUILD_ID}`;
}

let shown = false;

function showBanner(): void {
  if (shown) return;
  shown = true;
  const el = document.createElement('div');
  el.className = 'update-banner';
  el.setAttribute('role', 'status');
  el.innerHTML = `
    <i class="ti ti-sparkles" aria-hidden="true"></i>
    <span>Hay una versión nueva de chavales</span>
    <button type="button" data-reload>Actualizar</button>
    <button type="button" class="icon-btn small" data-close aria-label="Ahora no"><i class="ti ti-x" aria-hidden="true"></i></button>`;
  el.querySelector('[data-reload]')!.addEventListener('click', () => location.reload());
  el.querySelector('[data-close]')!.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
}

async function check(): Promise<void> {
  if (!navigator.onLine) return;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { version } = (await res.json()) as { version?: string };
    if (version && version !== BUILD_ID) showBanner();
  } catch {
    // sin conexión o sin version.json: ya se mirará otra vez
  }
}

export function watchForUpdates(): void {
  if (!import.meta.env.PROD) return;
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(serviceWorkerUrl()).catch(console.error);
  }
  setInterval(check, 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void check();
  });
}

/** Solo para probar el aviso en desarrollo (zona de pruebas) */
export const showUpdateBannerForTest = showBanner;
