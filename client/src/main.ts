import './styles/main.css';
import { errorMessage } from './api';
import { resume } from './actions';
import { createScreen } from './screens/create';
import { gameScreen } from './screens/game';
import { homeScreen } from './screens/home';
import { joinScreen } from './screens/join';
import { lobbyScreen } from './screens/lobby';
import { waitingScreen } from './screens/waiting';
import { store, type Screen } from './state';
import type { ScreenContext } from './ui/components';

const SCREENS: Record<Screen, (ctx: ScreenContext) => void> = {
  home: homeScreen,
  lobby: lobbyScreen,
  create: createScreen,
  join: joinScreen,
  waiting: waitingScreen,
  game: gameScreen,
};

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Falta #app');

let cleanups: (() => void)[] = [];

/** Pinta la pantalla actual; al cambiar de pantalla, limpia la anterior (suscripciones, timers). */
function show(screen: Screen): void {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  if (!root) return;
  SCREENS[screen]({ root, onCleanup: (fn) => cleanups.push(fn) });
  window.scrollTo(0, 0);
}

show(store.get().screen);
store.subscribe((state, previous) => {
  if (state.screen !== previous.screen) show(state.screen);
});

resume().catch((error: unknown) => store.set({ error: errorMessage(error) }));
