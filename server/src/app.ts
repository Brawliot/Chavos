import { randomInt, randomUUID } from 'node:crypto';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import {
  applyOrders,
  type GameDetail,
  type GameSummary,
  type PlayerInfo,
  createGame,
  validateOrder,
  viewFor,
  type NationOrder,
  type Order,
} from '@juego/shared';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { catchUp, startLoop } from './advance';
import type { Config } from './config';
import { transaction, type Pool } from './db';
import {
  botsFor,
  freeNations,
  GameSettings,
  getGame,
  playersOf,
  SCENARIOS,
  toConfig,
  type GameRow,
  type PlayerRow,
} from './games';
import { createHub, type Hub } from './hub';

// ---------------------------------------------------------------- errores

type HttpError = Error & { statusCode: number };

function httpError(statusCode: number, message: string): HttpError {
  return Object.assign(new Error(message), { statusCode });
}

const notFound = () => httpError(404, 'Partida desconocida');

// ---------------------------------------------------------------- esquemas de entrada

const Id = z.object({ id: z.uuid() });
/** Longitudes máximas de lo que escribe el jugador. */
export const LIMITS = { name: 32, message: 1000 } as const;

const NewPlayer = z.object({ name: z.string().trim().min(1).max(LIMITS.name) });
const NewGame = z.object({ scenario: z.string(), settings: GameSettings });
const Join = z.object({ nationId: z.string().min(1).max(64) });
/** La orden se valida entera con validateOrder (que comprueba todo lo que llega de la red). */
const NewOrder = z.object({ order: z.looseObject({ type: z.string() }) });
const NewMessage = z.object({
  to: z.string().min(1).max(64).nullable().default(null),
  text: z.string().trim().min(1).max(LIMITS.message),
});
const MessagesQuery = z.object({ after: z.coerce.number().int().min(0).default(0) });
const WsQuery = z.object({ token: z.string() });

// ---------------------------------------------------------------- identidad

/** El jugador del token (cabecera `Authorization: Bearer <token>`). */
async function playerByToken(pool: Pool, token: string | undefined): Promise<PlayerRow> {
  if (!token || !z.uuid().safeParse(token).success) {
    throw httpError(401, 'Falta un token de jugador válido');
  }
  const { rows } = await pool.query<PlayerRow>('SELECT * FROM players WHERE token = $1', [token]);
  const player = rows[0];
  if (!player) throw httpError(401, 'Token de jugador desconocido');
  return player;
}

function bearer(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
}

/** Token de la petición: la cabecera, o `?token=` (WebSocket). */
function requestToken(request: FastifyRequest): string | undefined {
  const query = request.query as Record<string, unknown> | undefined;
  return bearer(request) ?? (typeof query?.['token'] === 'string' ? query['token'] : undefined);
}

/** La URL sin el token (para los logs). */
export function redactUrl(url: string): string {
  return url.replace(/([?&]token=)[^&#]*/gi, '$1[oculto]');
}

/** El jugador juega en esa partida (tiene nación en ella). */
function nationIn(player: PlayerRow, gameId: string): string {
  if (player.game_id !== gameId || player.nation_id === null) {
    throw httpError(403, 'No juegas en esta partida');
  }
  return player.nation_id;
}

async function existingGame(pool: Pool, id: string): Promise<GameRow> {
  const game = await getGame(pool, id);
  if (!game) throw notFound();
  return game;
}

// ---------------------------------------------------------------- aplicación

export interface Server {
  app: FastifyInstance;
  hub: Hub;
  /** Arranca el bucle de avance (los tests lo llaman a mano con advanceDueGames). */
  startLoop(): void;
  close(): Promise<void>;
}

export interface ServerOptions {
  /** Destino de los logs (por defecto, la salida estándar). */
  logStream?: { write(line: string): void };
}

export async function buildServer(
  config: Config,
  pool: Pool,
  options: ServerOptions = {},
): Promise<Server> {
  const app = Fastify({
    bodyLimit: config.BODY_LIMIT_BYTES,
    logger: {
      level: config.LOG_LEVEL,
      ...(options.logStream ? { stream: options.logStream } : {}),
      // El token nunca va a los logs: ni en la URL del WebSocket (?token=) ni en las cabeceras
      // (el serializador no las incluye; redact, por si alguien las registra).
      serializers: {
        req: (request: { method: string; url: string; ip?: string }) => ({
          method: request.method,
          url: redactUrl(request.url),
          remoteAddress: request.ip,
        }),
      },
      redact: ['req.headers.authorization', 'headers.authorization'],
    },
  });
  const hub = createHub();
  await app.register(websocket);
  // Límite de peticiones por token (o por IP si no hay token).
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_MAX,
    timeWindow: config.RATE_LIMIT_WINDOW_MS,
    keyGenerator: (request) => requestToken(request) ?? request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Demasiadas peticiones: espera ${Math.ceil(context.ttl / 1000)} s`,
    }),
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      const issues = error.issues.map((i) => `${i.path.join('.') || 'entrada'}: ${i.message}`);
      return reply.code(400).send({ error: `Datos inválidos (${issues.join('; ')})` });
    }
    // Los nuestros (httpError) y los de Fastify (JSON mal formado...) traen statusCode.
    const { statusCode = 500, message = '' } = error as Partial<HttpError>;
    if (statusCode >= 500) {
      request.log.error(error);
      return reply.code(500).send({ error: 'Error interno' });
    }
    return reply.code(statusCode).send({ error: message });
  });

  const auth = (request: FastifyRequest) => playerByToken(pool, bearer(request));

  app.get('/health', async () => ({ ok: true }));

  app.post('/players', async (request, reply) => {
    const { name } = NewPlayer.parse(request.body);
    const token = randomUUID();
    const { rows } = await pool.query<{ id: string }>(
      'INSERT INTO players (token, name) VALUES ($1, $2) RETURNING id',
      [token, name],
    );
    return reply.code(201).send({ playerId: rows[0]?.id, token, name });
  });

  app.post('/games', async (request, reply) => {
    const player = await auth(request);
    const { scenario, settings } = NewGame.parse(request.body);
    const data = SCENARIOS[scenario];
    if (!data) throw httpError(400, `Escenario desconocido: ${scenario}`);
    const config = toConfig(settings, settings.seed ?? randomInt(2 ** 31));
    const state = createGame(data, config.seed, { maxTick: config.maxTick });
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO games (scenario, config, state, creator_id)
       VALUES ($1, $2, $3::json, $4) RETURNING id`,
      [scenario, config, JSON.stringify(state), player.id],
    );
    return reply.code(201).send({ gameId: rows[0]?.id, config });
  });

  /** Resumen público de una partida (lobby y sala de espera). */
  async function summary(game: GameRow & { creator_name: string }): Promise<GameSummary> {
    const players = await playersOf(pool, game.id);
    const scenario = SCENARIOS[game.scenario];
    return {
      gameId: game.id,
      scenario: game.scenario,
      status: game.status,
      tick: game.tick,
      config: game.config,
      creator: game.creator_name,
      nations: (scenario?.nations ?? []).map((n) => ({
        id: n.id,
        name: n.name,
        side: n.side,
        playable: n.playable !== false,
      })),
      players: players.map((p) => ({ name: p.name, nationId: p.nation_id })),
      freeNations: scenario ? freeNations(scenario, players) : [],
    };
  }

  const WITH_CREATOR = `SELECT g.*, p.name AS creator_name FROM games g
    JOIN players p ON p.id = g.creator_id`;

  app.get('/players/me', async (request): Promise<PlayerInfo> => {
    const player = await auth(request);
    return {
      playerId: player.id,
      name: player.name,
      gameId: player.game_id,
      nationId: player.nation_id,
    };
  });

  app.get('/games', async (): Promise<GameSummary[]> => {
    const { rows } = await pool.query<GameRow & { creator_name: string }>(
      `${WITH_CREATOR} WHERE g.status = 'lobby' ORDER BY g.created_at`,
    );
    return Promise.all(rows.map(summary));
  });

  app.get('/games/:id', async (request): Promise<GameDetail> => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const { rows } = await pool.query<GameRow & { creator_name: string }>(
      `${WITH_CREATOR} WHERE g.id = $1`,
      [id],
    );
    const game = rows[0];
    if (!game) throw notFound();
    return { ...(await summary(game)), youAreCreator: game.creator_id === player.id };
  });

  app.post('/games/:id/join', async (request) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const { nationId } = Join.parse(request.body);
    return transaction(pool, async (client) => {
      const game = await getGame(client, id, true);
      if (!game) throw notFound();
      if (game.status !== 'lobby') throw httpError(409, 'La partida ya ha empezado');
      // Se puede cambiar de partida cuando la anterior ha terminado.
      if (player.game_id !== null && player.game_id !== id) {
        const previous = await getGame(client, player.game_id);
        if (previous && previous.status !== 'finished') {
          throw httpError(409, 'Ya estás en una partida');
        }
      }
      if (player.game_id === id) throw httpError(409, 'Ya estás en esta partida');
      const scenario = SCENARIOS[game.scenario];
      const nation = scenario?.nations.find((n) => n.id === nationId);
      if (!scenario || !nation || nation.playable === false) {
        throw httpError(400, 'Esa nación no es jugable en esta partida');
      }
      if (!freeNations(scenario, await playersOf(client, id)).includes(nationId)) {
        throw httpError(409, 'Esa nación ya tiene jugador');
      }
      await client.query('UPDATE players SET game_id = $2, nation_id = $3 WHERE id = $1', [
        player.id,
        id,
        nationId,
      ]);
      return { gameId: id, nationId };
    });
  });

  app.post('/games/:id/start', async (request) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const game = await transaction(pool, async (client) => {
      const game = await getGame(client, id, true);
      if (!game) throw notFound();
      if (game.creator_id !== player.id) throw httpError(403, 'Solo el creador puede empezarla');
      if (game.status !== 'lobby') throw httpError(409, 'La partida ya ha empezado');
      const scenario = SCENARIOS[game.scenario];
      if (!scenario) throw httpError(500, `Escenario desconocido: ${game.scenario}`);
      const bots = botsFor(scenario, await playersOf(client, id), game.config.seed);
      const now = new Date();
      const deadline =
        game.config.mode === 'turns'
          ? new Date(now.getTime() + game.config.turnSeconds * 1000)
          : null;
      await client.query(
        `UPDATE games SET status = 'running', bots = $2, last_advance_at = $3, turn_deadline = $4
         WHERE id = $1`,
        [id, JSON.stringify(bots), now, deadline],
      );
      return game;
    });
    hub.sendStatus(id, 'running', null);
    return { gameId: id, status: 'running', tick: game.tick };
  });

  app.get('/games/:id/state', async (request) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const game = await existingGame(pool, id);
    const nationId = nationIn(player, id);
    return {
      gameId: id,
      status: game.status,
      config: game.config,
      tick: game.tick,
      nationId,
      view: viewFor(game.state, nationId),
    };
  });

  app.post('/games/:id/orders', async (request, reply) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const order = NewOrder.parse(request.body).order as unknown as Order;
    const game = await existingGame(pool, id);
    const nationId = nationIn(player, id);
    if (game.status !== 'running') throw httpError(409, 'La partida no está en curso');
    // Se valida contra el estado con las órdenes pendientes ya aplicadas: es el estado en el que
    // se aplicará (por ejemplo, el ejército que se acaba de separar ya existe).
    const { rows: pending } = await pool.query<{ nation_id: string; order_data: Order }>(
      `SELECT nation_id, order_data FROM orders
       WHERE game_id = $1 AND applied_tick IS NULL AND (validation->>'ok')::boolean ORDER BY id`,
      [id],
    );
    const next = game.state;
    applyOrders(
      next,
      pending.map((o): NationOrder => ({ nationId: o.nation_id, order: o.order_data })),
      [],
    );
    const validation = validateOrder(next, nationId, order);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO orders (game_id, player_id, nation_id, tick, order_data, validation)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [id, player.id, nationId, game.tick, JSON.stringify(order), validation],
    );
    // El mensaje es exactamente el de validateOrder, que no revela nada que la nación no vea.
    if (!validation.ok) return reply.code(400).send({ error: validation.reason });
    return reply.code(202).send({ orderId: rows[0]?.id, appliesAfterTick: game.tick });
  });

  app.post('/games/:id/ready', async (request) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const game = await existingGame(pool, id);
    nationIn(player, id);
    if (game.config.mode !== 'turns') throw httpError(409, 'La partida no es por turnos');
    if (game.status !== 'running') throw httpError(409, 'La partida no está en curso');
    await pool.query('UPDATE players SET ready = true WHERE id = $1', [player.id]);
    const advanced = await catchUp(pool, hub, id, new Date(), config.TICKS_PER_BATCH);
    return { ready: true, advancedTicks: advanced };
  });

  app.post('/games/:id/messages', async (request, reply) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const { to, text } = NewMessage.parse(request.body);
    const game = await existingGame(pool, id);
    const from = nationIn(player, id);
    if (to !== null && !Object.hasOwn(game.state.nations, to)) {
      throw httpError(400, 'Nación desconocida');
    }
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO messages (game_id, from_nation, to_nation, text, tick)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [id, from, to, text, game.tick],
    );
    const message = { id: rows[0]?.id ?? '', from, to, text, tick: game.tick };
    hub.sendChat(id, message);
    return reply.code(201).send(message);
  });

  app.get('/games/:id/messages', async (request) => {
    const player = await auth(request);
    const { id } = Id.parse(request.params);
    const { after } = MessagesQuery.parse(request.query);
    await existingGame(pool, id);
    const nationId = nationIn(player, id);
    const { rows } = await pool.query<{
      id: string;
      from_nation: string;
      to_nation: string | null;
      text: string;
      tick: number;
    }>(
      `SELECT id, from_nation, to_nation, text, tick FROM messages
       WHERE game_id = $1 AND id > $3 AND (to_nation IS NULL OR to_nation = $2 OR from_nation = $2)
       ORDER BY id`,
      [id, nationId, after],
    );
    return rows.map((m) => ({
      id: m.id,
      from: m.from_nation,
      to: m.to_nation,
      text: m.text,
      tick: m.tick,
    }));
  });

  // WebSocket: el token va en la URL (?token=), porque el navegador no puede poner cabeceras.
  // La autenticación se hace antes de aceptar la conexión: sin token válido, 401.
  app.get(
    '/games/:id/ws',
    {
      websocket: true,
      preValidation: async (request) => {
        const { id } = Id.parse(request.params);
        const player = await playerByToken(pool, WsQuery.parse(request.query).token);
        nationIn(player, id);
        await existingGame(pool, id);
      },
    },
    async (socket, request) => {
      const { id } = Id.parse(request.params);
      const player = await playerByToken(pool, WsQuery.parse(request.query).token);
      const connection = { playerId: player.id, nationId: nationIn(player, id), socket };
      const remove = hub.add(id, connection);
      socket.on('close', remove);
      const game = await existingGame(pool, id);
      hub.sendState(id, game.state, [], connection);
    },
  );

  let stopLoop: (() => Promise<void>) | null = null;
  return {
    app,
    hub,
    startLoop() {
      stopLoop = startLoop(pool, hub, config.LOOP_INTERVAL_MS, config.TICKS_PER_BATCH, (error) =>
        app.log.error(error, 'Error al avanzar las partidas'),
      );
    },
    async close() {
      await stopLoop?.();
      await app.close();
    },
  };
}
