import type { GameSettings, NationId, ServerMessage } from '@juego/shared';
import { api, ApiError } from './api';
import { connectGame } from './socket';
import { store, withEvents, withMessage, withoutGame } from './state';
import { clearSession, loadSession, saveSession } from './storage';

/**
 * Flujos de la aplicación: llaman a la API, guardan lo que vuelve en el estado y cambian de
 * pantalla. Las pantallas solo pintan el estado y llaman a estas funciones.
 */

let socket: { close(): void } | null = null;

function token(): string {
  const player = store.get().player;
  if (!player) throw new Error('No has entrado');
  return player.token;
}

function currentGame(): string {
  const gameId = store.get().gameId;
  if (!gameId) throw new Error('No estás en ninguna partida');
  return gameId;
}

// ---------------------------------------------------------------- sesión

/** Al abrir la aplicación: sigue con la sesión guardada (y su partida, si tiene una). */
export async function resume(): Promise<void> {
  const session = loadSession();
  if (!session) return;
  store.set({ player: session });
  try {
    const me = await api.me(session.token);
    store.set({ player: { token: session.token, name: me.name } });
    if (me.gameId) await openGame(me.gameId, me.nationId);
    else store.set({ screen: 'lobby' });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      // El servidor ya no conoce ese jugador: se entra de nuevo.
      clearSession();
      store.set({ player: null, screen: 'home' });
      return;
    }
    throw error;
  }
}

/** Entra con un nombre nuevo (crea un jugador y guarda su token). */
export async function login(name: string): Promise<void> {
  const player = await api.createPlayer(name);
  const session = { token: player.token, name: player.name };
  saveSession(session);
  store.set({ player: session, screen: 'lobby' });
}

/** Sigue con el jugador guardado. */
export async function continueSession(): Promise<void> {
  await resume();
  if (store.get().screen === 'home' && store.get().player) store.set({ screen: 'lobby' });
}

/** Olvida el jugador guardado (para entrar con otro nombre). */
export function logout(): void {
  leaveGame();
  clearSession();
  store.set({ player: null, screen: 'home' });
}

// ---------------------------------------------------------------- lobby

export async function createGame(settings: GameSettings): Promise<void> {
  const { gameId } = await api.createGame(token(), settings);
  await chooseGame(gameId);
}

/** Elige una partida del lobby para unirse. */
export async function chooseGame(gameId: string): Promise<void> {
  const game = await api.game(token(), gameId);
  store.set({ game, screen: 'join' });
}

export async function joinGame(nationId: NationId): Promise<void> {
  const game = store.get().game;
  if (!game) throw new Error('Elige antes una partida');
  await api.join(token(), game.gameId, nationId);
  await openGame(game.gameId, nationId);
}

/** Abre la partida del jugador: la sala de espera si no ha empezado; si no, la partida. */
export async function openGame(gameId: string, nationId: NationId | null): Promise<void> {
  const game = await api.game(token(), gameId);
  store.set({ gameId, nationId, game, status: game.status, config: game.config });
  connect(gameId);
  if (game.status === 'lobby') store.set({ screen: 'waiting' });
  else await enterGame();
}

/** Vuelve a pedir el detalle de la partida (sala de espera). */
export async function refreshGame(): Promise<void> {
  const game = await api.game(token(), currentGame());
  store.set({ game, status: game.status });
  if (game.status !== 'lobby' && store.get().screen === 'waiting') await enterGame();
}

export async function startGame(): Promise<void> {
  await api.start(token(), currentGame());
  await enterGame();
}

// ---------------------------------------------------------------- partida

/** Pide el estado completo de la partida y pasa a su pantalla. */
export async function enterGame(): Promise<void> {
  const gameId = currentGame();
  const [state, messages] = await Promise.all([
    api.state(token(), gameId),
    api.messages(token(), gameId),
  ]);
  store.set({
    nationId: state.nationId,
    status: state.status,
    config: state.config,
    view: state.view,
    result: state.view.result,
    messages,
    screen: 'game',
  });
}

export async function confirmTurn(): Promise<void> {
  await api.ready(token(), currentGame());
}

/** Vuelve al lobby (la partida sigue; se puede volver a ella). */
export function backToLobby(): void {
  leaveGame();
  store.set({ screen: 'lobby' });
}

function leaveGame(): void {
  socket?.close();
  socket = null;
  store.set(withoutGame());
}

// ---------------------------------------------------------------- tiempo real

/** Aplica al estado un mensaje del servidor. */
export function handleMessage(message: ServerMessage): void {
  switch (message.type) {
    case 'state':
      store.set((s) => ({
        view: message.view,
        result: message.view.result,
        status: message.view.result ? 'finished' : s.status,
        events: withEvents(s.events, message.events),
      }));
      return;
    case 'status':
      store.set({ status: message.status, result: message.result });
      if (message.status === 'running' && store.get().screen === 'waiting') {
        void enterGame().catch(() => refreshGame());
      }
      return;
    case 'message':
      store.set((s) => ({ messages: withMessage(s.messages, message.message) }));
      return;
  }
}

function connect(gameId: string): void {
  socket?.close();
  socket = connectGame(gameId, token(), {
    onMessage: handleMessage,
    onConnection: (connection) => store.set({ connection }),
    // Al volver a conectar se pide todo de nuevo: lo perdido mientras no había conexión.
    onReconnect: () => {
      const refresh = store.get().screen === 'game' ? enterGame : refreshGame;
      void refresh().catch(() => {});
    },
  });
}
