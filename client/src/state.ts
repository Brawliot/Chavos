import type {
  ChatMessage,
  GameDetail,
  GameEvent,
  GameModeConfig,
  GameResult,
  GameStatus,
  GameView,
  NationId,
} from '@juego/shared';

export type Screen = 'home' | 'lobby' | 'create' | 'join' | 'waiting' | 'game';
export type Connection = 'offline' | 'connecting' | 'online';

/** Un evento recibido, con un número para listarlo (los más recientes primero). */
export interface ReceivedEvent {
  seq: number;
  event: GameEvent;
}

export interface AppState {
  screen: Screen;
  player: { token: string; name: string } | null;
  /** Partida actual (en la sala de espera o jugándose) y la nación propia. */
  gameId: string | null;
  nationId: NationId | null;
  /** Detalle de la partida (lobby y sala de espera). */
  game: GameDetail | null;
  status: GameStatus | null;
  config: GameModeConfig | null;
  view: GameView | null;
  result: GameResult | null;
  events: ReceivedEvent[];
  messages: ChatMessage[];
  connection: Connection;
  /** Último error para mostrar (null: ninguno). */
  error: string | null;
}

export function initialState(): AppState {
  return {
    screen: 'home',
    player: null,
    gameId: null,
    nationId: null,
    game: null,
    status: null,
    config: null,
    view: null,
    result: null,
    events: [],
    messages: [],
    connection: 'offline',
    error: null,
  };
}

export type Listener<T> = (state: T, previous: T) => void;

/** Estado con suscripción a cambios. Cada cambio crea un objeto nuevo (el anterior no cambia). */
export function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<Listener<T>>();
  return {
    get: (): T => state,
    set(change: Partial<T> | ((current: T) => Partial<T>)): void {
      const previous = state;
      state = { ...state, ...(typeof change === 'function' ? change(state) : change) };
      for (const listener of [...listeners]) listener(state, previous);
    },
    /** Devuelve la función que cancela la suscripción. */
    subscribe(listener: Listener<T>): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Store<T extends object> = ReturnType<typeof createStore<T>>;

/** Eventos que se guardan como mucho (los más antiguos se descartan). */
export const MAX_EVENTS = 200;

/** Añade eventos nuevos delante (el más reciente primero), con un máximo. */
export function withEvents(
  current: ReceivedEvent[],
  incoming: GameEvent[],
  max = MAX_EVENTS,
): ReceivedEvent[] {
  if (incoming.length === 0) return current;
  let seq = current[0]?.seq ?? 0;
  const added = incoming.map((event) => ({ seq: ++seq, event })).reverse();
  return [...added, ...current].slice(0, max);
}

/** Añade un mensaje de chat si no estaba, en orden de id. */
export function withMessage(messages: ChatMessage[], message: ChatMessage): ChatMessage[] {
  if (messages.some((m) => m.id === message.id)) return messages;
  return [...messages, message].sort((a, b) => Number(a.id) - Number(b.id));
}

/** Estado al salir de una partida: se olvida todo lo de la partida. */
export function withoutGame(): Partial<AppState> {
  return {
    gameId: null,
    nationId: null,
    game: null,
    status: null,
    config: null,
    view: null,
    result: null,
    events: [],
    messages: [],
    connection: 'offline',
    error: null,
  };
}

export const store = createStore<AppState>(initialState());
