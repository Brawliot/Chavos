import '@tabler/icons-webfont/dist/tabler-icons.min.css';
import './styles.css';
import { api } from './api';
import { watchForUpdates } from './update';
import { hasSession, setSession } from './session';
import { errorView, loadingView, type Cleanup, type ScreenCtx } from './ui';
import { renderHome } from './screens/home';
import { renderGroup } from './screens/group';
import { renderLogin } from './screens/login';
import { renderCreate } from './screens/create';
import { renderJoin } from './screens/join';
import { renderInvite } from './screens/invite';
import { renderInfo } from './screens/info';
import { renderPlay } from './screens/play';
import { renderDev } from './screens/dev';
import { renderHistory } from './screens/history';
import { renderSettings } from './screens/settings';
import { renderProfileEdit } from './screens/profile';
import { renderLegalNotice, renderPrivacy } from './screens/legal';

const app = document.getElementById('app')!;

type Screen = (root: HTMLElement, ctx: ScreenCtx, ...args: string[]) => Cleanup | void | Promise<Cleanup | void>;

// Rutas (con hash):
//   #/                       grupos y perfil
//   #/crear                  crear grupo
//   #/unirse[/CODIGO]        unirse por código o enlace
//   #/grupo/<id>             pantalla del grupo
//   #/grupo/<id>/invitar     compartir código y enlace
//   #/grupo/<id>/info        miembros y salir del grupo
//   #/grupo/<id>/jugar       partida (?prueba para el intento de prueba)
//   #/grupo/<id>/historial   días anteriores
//   #/ajustes                avisos, privacidad y borrar cuenta
//   #/perfil                 cambiar nombre y color
//   #/privacidad, #/aviso-legal   textos legales (también sin registro)
//   #/dev[/<juego>]          zona de pruebas de juegos (solo en desarrollo)
const ROUTES: [RegExp, Screen][] = [
  [/^\/crear$/, renderCreate],
  [/^\/unirse(?:\/([A-Za-z0-9]+))?$/, renderJoin],
  [/^\/grupo\/([\w-]+)\/invitar$/, renderInvite],
  [/^\/grupo\/([\w-]+)\/info$/, renderInfo],
  [/^\/grupo\/([\w-]+)\/jugar$/, renderPlay],
  [/^\/grupo\/([\w-]+)\/historial$/, renderHistory],
  [/^\/ajustes$/, renderSettings],
  [/^\/perfil$/, renderProfileEdit],
  [/^\/privacidad$/, renderPrivacy],
  [/^\/aviso-legal$/, renderLegalNotice],
  [/^\/grupo\/([\w-]+)$/, renderGroup],
  ...(import.meta.env.DEV ? ([[/^\/dev(?:\/([\w-]+))?$/, renderDev]] as [RegExp, Screen][]) : []),
  [/^\/?$/, renderHome],
];

let cleanup: Cleanup | void;
let routeId = 0;

async function route(): Promise<void> {
  const id = ++routeId;
  cleanup?.();
  cleanup = undefined;
  window.scrollTo(0, 0);

  const [path, query = ''] = (location.hash.replace(/^#/, '') || '/').split('?');
  const ctx: ScreenCtx = { alive: () => id === routeId, params: new URLSearchParams(query) };

  // Sin registro: primero el registro y luego a donde iba (por ejemplo, un enlace de invitación)
  const publicPage = path.startsWith('/dev') || path === '/privacidad' || path === '/aviso-legal';
  if (!hasSession() && !publicPage) {
    renderLogin(app, () => route());
    return;
  }

  const match = ROUTES.find(([re]) => re.test(path));
  if (!match) {
    location.hash = '/';
    return;
  }
  const args = path.match(match[0])!.slice(1).filter((x): x is string => x !== undefined);
  const result = await match[1](app, ctx, ...args);
  if (ctx.alive()) cleanup = result;
  else result?.();
}

// Aviso de "sin conexión"
function connectionBanner(): void {
  let banner = document.querySelector<HTMLElement>('.offline');
  if (!navigator.onLine) {
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'offline';
      banner.setAttribute('role', 'status');
      banner.innerHTML = '<i class="ti ti-wifi-off" aria-hidden="true"></i> Sin conexión';
      document.body.appendChild(banner);
    }
  } else {
    banner?.remove();
  }
}
window.addEventListener('online', connectionBanner);
window.addEventListener('offline', connectionBanner);

async function boot(): Promise<void> {
  connectionBanner();
  app.innerHTML = loadingView();
  try {
    setSession(await api.session());
  } catch (e) {
    console.error(e);
    app.innerHTML = errorView('No se ha podido arrancar la app.');
    app.querySelector('[data-retry]')!.addEventListener('click', boot);
    return;
  }
  window.addEventListener('hashchange', () => void route());
  await route();
}

void boot();

// App instalable y aviso de versión nueva (solo en la versión publicada)
window.addEventListener('load', watchForUpdates);
