import type {
  ChatMessage,
  GameDetail,
  GameModeConfig,
  GameSettings,
  GameSummary,
  NationId,
  NewPlayer,
  Order,
  PlayerInfo,
  StateResponse,
} from '@juego/shared';

/** Dirección del servidor. En desarrollo, /api (Vite lo pasa al servidor). */
export const API_BASE: string = import.meta.env.VITE_API_URL ?? '/api';

/** Error de una petición, con un mensaje para mostrar. status 0: sin conexión. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Mensaje legible de cualquier error. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Error desconocido';
}

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  token: string | null,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'No hay conexión con el servidor');
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!response.ok) {
    const message = typeof data?.error === 'string' ? data.error : `Error ${response.status}`;
    throw new ApiError(response.status, message);
  }
  return data as T;
}

/** Una función por endpoint del servidor (docs/servidor.md). */
export const api = {
  createPlayer: (name: string) => request<NewPlayer>('POST', '/players', null, { name }),
  me: (token: string) => request<PlayerInfo>('GET', '/players/me', token),
  listGames: (token: string) => request<GameSummary[]>('GET', '/games', token),
  game: (token: string, gameId: string) => request<GameDetail>('GET', `/games/${gameId}`, token),
  createGame: (token: string, settings: GameSettings) =>
    request<{ gameId: string; config: GameModeConfig }>('POST', '/games', token, {
      scenario: 'test',
      settings,
    }),
  join: (token: string, gameId: string, nationId: NationId) =>
    request<{ gameId: string; nationId: NationId }>('POST', `/games/${gameId}/join`, token, {
      nationId,
    }),
  start: (token: string, gameId: string) =>
    request<{ gameId: string; status: string; tick: number }>(
      'POST',
      `/games/${gameId}/start`,
      token,
    ),
  state: (token: string, gameId: string) =>
    request<StateResponse>('GET', `/games/${gameId}/state`, token),
  order: (token: string, gameId: string, order: Order) =>
    request<{ orderId: string; appliesAfterTick: number }>(
      'POST',
      `/games/${gameId}/orders`,
      token,
      { order },
    ),
  ready: (token: string, gameId: string) =>
    request<{ ready: boolean; advancedTicks: number }>('POST', `/games/${gameId}/ready`, token),
  sendMessage: (token: string, gameId: string, text: string, to: NationId | null = null) =>
    request<ChatMessage>('POST', `/games/${gameId}/messages`, token, { to, text }),
  messages: (token: string, gameId: string, after = 0) =>
    request<ChatMessage[]>('GET', `/games/${gameId}/messages?after=${after}`, token),
};
