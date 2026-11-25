import { GAME_NAME } from '@juego/shared';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) app.textContent = GAME_NAME;
