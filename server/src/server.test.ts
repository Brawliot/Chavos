import {
  createGame,
  playTick,
  TEST_SCENARIO,
  validateOrder,
  viewFor,
  type GameEvent,
  type GameState,
  type Order,
} from '@juego/shared';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { advanceDueGames, advanceGame } from './advance';
import { buildServer, LIMITS, type Server, type ServerOptions } from './app';
import { loadConfig, type Config } from './config';
import { createPool, migrate, type Pool } from './db';
import { botsFor, msPerTick, playersOf, type GameRow } from './games';
import type { ServerMessage } from './hub';

const TEST_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgres://juego:juego@localhost:5432/juego_test';
const config: Config = {
  ...loadConfig({}),
  LOG_LEVEL: 'silent',
  TICKS_PER_BATCH: 24,
  RATE_LIMIT_MAX: 100_000,
};

let pool: Pool;
let server: Server;

/** Crea la base de datos de test si no existe (conectándose a la de la misma URL sin `_test`). */
async function ensureDatabase(): Promise<void> {
  const url = new URL(TEST_URL);
  const name = url.pathname.slice(1);
  const admin = new pg.Client({ connectionString: TEST_URL.replace(/_test$/, '') });
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
}

beforeAll(async () => {
  await ensureDatabase();
  pool = createPool(TEST_URL);
  await migrate(pool);
});

beforeEach(async () => {
  await pool.query('TRUNCATE players, games, orders, messages RESTART IDENTITY CASCADE');
  server = await buildServer(config, pool);
  await server.app.ready();
});

/** Cierra el servidor y arranca otro con otra configuración. */
async function restart(
  overrides: Partial<Config> = {},
  options: ServerOptions = {},
): Promise<void> {
  await server.close();
  server = await buildServer({ ...config, ...overrides }, pool, options);
  await server.app.ready();
}

afterEach(async () => {
  await server.close();
});

afterAll(async () => {
  await pool.end();
});

// ---------------------------------------------------------------- ayudas

async function api(
  method: 'GET' | 'POST',
  url: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> & unknown[] }> {
  const response = await server.app.inject({
    method,
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(body === undefined ? {} : { payload: body as object }),
  });
  return { status: response.statusCode, body: response.json() };
}

async function newPlayer(name: string): Promise<string> {
  const { status, body } = await api('POST', '/players', undefined, { name });
  expect(status).toBe(201);
  return body['token'] as string;
}

const REALTIME = { mode: 'realtime', speed: 12, days: 30, seed: 7 } as const;

async function newGame(token: string, settings: object = REALTIME): Promise<string> {
  const { status, body } = await api('POST', '/games', token, { scenario: 'test', settings });
  expect(status).toBe(201);
  return body['gameId'] as string;
}

async function join(token: string, gameId: string, nationId: string): Promise<void> {
  const { status } = await api('POST', `/games/${gameId}/join`, token, { nationId });
  expect(status).toBe(200);
}

/** Partida con azul (creador) y rojo, empezada. */
async function twoPlayers(settings: object = REALTIME) {
  const azul = await newPlayer('Ana');
  const rojo = await newPlayer('Rui');
  const gameId = await newGame(azul, settings);
  await join(azul, gameId, 'azul');
  await join(rojo, gameId, 'rojo');
  expect((await api('POST', `/games/${gameId}/start`, azul)).status).toBe(200);
  return { azul, rojo, gameId };
}

async function gameRow(id: string): Promise<GameRow> {
  const { rows } = await pool.query<GameRow>('SELECT * FROM games WHERE id = $1', [id]);
  if (!rows[0]) throw new Error('Sin partida');
  return rows[0];
}

/** Retrasa el último avance (tiempo real) como si hubieran pasado `ticks` ticks. */
async function rewind(gameId: string, ticks: number): Promise<void> {
  const ms = ticks * msPerTick(REALTIME.speed);
  await pool.query(
    `UPDATE games SET last_advance_at = last_advance_at - ($2 || ' milliseconds')::interval
     WHERE id = $1`,
    [gameId, String(ms)],
  );
}

async function order(token: string, gameId: string, body: Order) {
  return api('POST', `/games/${gameId}/orders`, token, { order: body });
}

async function socket(token: string, gameId: string): Promise<ServerMessage[]> {
  const ws = await server.app.injectWS(`/games/${gameId}/ws?token=${token}`);
  const received: ServerMessage[] = [];
  ws.on('message', (data: Buffer) => received.push(JSON.parse(data.toString()) as ServerMessage));
  return received;
}

const until = async (check: () => Promise<boolean> | boolean, timeoutMs = 20_000) => {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Tiempo agotado');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

// ---------------------------------------------------------------- tests

describe('servidor', () => {
  it('flujo completo: jugadores, partida, unirse, empezar, orden y avance según la simulación', async () => {
    const azul = await newPlayer('Ana');
    const rojo = await newPlayer('Rui');
    const gameId = await newGame(azul);

    const lobby = await api('GET', '/games');
    expect(lobby.body).toHaveLength(1);
    expect(lobby.body[0]).toMatchObject({
      gameId,
      freeNations: ['azul', 'rojo', 'verde', 'negro'],
    });
    await join(azul, gameId, 'azul');
    await join(rojo, gameId, 'rojo');
    expect((await api('POST', `/games/${gameId}/join`, rojo, { nationId: 'gris' })).status).toBe(
      409,
    );
    // Sala de espera: la partida, sus jugadores y quién la creó.
    const detail = await api('GET', `/games/${gameId}`, rojo);
    expect(detail.body).toMatchObject({
      status: 'lobby',
      youAreCreator: false,
      freeNations: ['verde', 'negro'],
      players: [
        { name: 'Ana', nationId: 'azul' },
        { name: 'Rui', nationId: 'rojo' },
      ],
    });
    expect((detail.body['nations'] as { id: string; playable: boolean }[]).at(-1)).toMatchObject({
      id: 'gris',
      playable: false,
    });
    expect((await api('GET', `/games/${gameId}`, azul)).body['youAreCreator']).toBe(true);
    expect((await api('GET', '/players/me', rojo)).body).toMatchObject({
      name: 'Rui',
      gameId,
      nationId: 'rojo',
    });
    expect((await api('POST', `/games/${gameId}/start`, rojo)).status).toBe(403);
    expect((await api('POST', `/games/${gameId}/start`, azul)).status).toBe(200);
    expect((await api('GET', '/games')).body).toHaveLength(0);

    const move: Order = { type: 'move', armyId: 'azul-1', to: 'llanura-central' };
    const accepted = await order(azul, gameId, move);
    expect(accepted.status).toBe(202);
    await rewind(gameId, 3);
    await advanceDueGames(pool, server.hub, new Date(), 24);

    // Lo mismo, en memoria: la orden se aplica en el primer tick y los bots juegan igual.
    const expected = createGame(TEST_SCENARIO, REALTIME.seed, { maxTick: REALTIME.days * 24 });
    const roster = botsFor(TEST_SCENARIO, await playersOf(pool, gameId), REALTIME.seed);
    for (let i = 0; i < 3; i++) {
      playTick(expected, roster, i === 0 ? [{ nationId: 'azul', order: move }] : [], REALTIME.seed);
    }
    const state = await api('GET', `/games/${gameId}/state`, azul);
    expect(state.status).toBe(200);
    expect(state.body['tick']).toBe(3);
    expect(state.body['view']).toEqual(JSON.parse(JSON.stringify(viewFor(expected, 'azul'))));
    const army = (state.body['view'] as ReturnType<typeof viewFor>).armies['azul-1'];
    expect(army?.full?.path).toEqual(['llanura-central']);
    expect(army?.full?.progressKm).toBeGreaterThan(0);
  });

  it('una orden inválida da 400 con el mensaje de validateOrder', async () => {
    const { azul, gameId } = await twoPlayers();
    const bad: Order = { type: 'move', armyId: 'azul-1', to: 'isla' };
    const expected = validateOrder((await gameRow(gameId)).state, 'azul', bad);
    expect(expected.ok).toBe(false);
    const response = await order(azul, gameId, bad);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: expected.ok ? '' : expected.reason });
    // Queda en el registro, como rechazada, y no se aplica.
    const { rows } = await pool.query('SELECT validation FROM orders');
    expect(rows).toEqual([{ validation: { ok: false, reason: 'No hay ruta hasta el destino' } }]);
    // Datos mal formados: 400 de validación de entrada. Sin token: 401.
    expect((await api('POST', `/games/${gameId}/orders`, azul, { order: 3 })).status).toBe(400);
    expect((await order('', gameId, bad)).status).toBe(401);
  });

  it('un jugador no ve ni mueve ejércitos ajenos ni recibe eventos o mensajes ajenos', async () => {
    const { azul, rojo, gameId } = await twoPlayers();
    const view = (await api('GET', `/games/${gameId}/state`, rojo)).body['view'] as ReturnType<
      typeof viewFor
    >;
    expect(view.nationId).toBe('rojo');
    expect(view.nations['azul']?.resources).toBeNull();
    for (const army of Object.values(view.armies)) {
      if (army.owner !== 'rojo') expect(army.full).toBeNull();
    }
    expect(JSON.stringify(view)).not.toContain('"rng"');

    // Mover un ejército ajeno da el mismo error que uno que no existe.
    const foreign = await order(rojo, gameId, { type: 'stop', armyId: 'azul-1' });
    const missing = await order(rojo, gameId, { type: 'stop', armyId: 'no-existe' });
    expect(foreign).toEqual({ status: 400, body: { error: 'Ejército desconocido' } });
    expect(missing).toEqual(foreign);

    // Eventos: cada uno recibe los suyos (filtrados con eventsFor).
    const azulMessages = await socket(azul, gameId);
    const rojoMessages = await socket(rojo, gameId);
    await until(() => azulMessages.length > 0 && rojoMessages.length > 0);
    // azul-1 llega a llanura-central (90 km) en menos de 48 ticks.
    const move: Order = { type: 'move', armyId: 'azul-1', to: 'llanura-central' };
    expect((await order(azul, gameId, move)).status).toBe(202);
    await rewind(gameId, 48);
    await advanceDueGames(pool, server.hub, new Date(), 24);
    await until(() => rojoMessages.some((m) => m.type === 'state' && m.tick === 48));
    const PRIVATE = ['orderRejected', 'actionCompleted', 'techResearched', 'intelReport'];
    const received = (messages: ServerMessage[]): GameEvent[] =>
      messages.flatMap((m) => (m.type === 'state' ? m.events : []));
    for (const event of received(rojoMessages)) {
      if (PRIVATE.includes(event.type) && 'nationId' in event) expect(event.nationId).toBe('rojo');
      if (event.type === 'armyArrived' && event.nationId === 'azul') {
        // Solo si lo ve: llegó a una provincia vecina de las suyas.
        expect(['llanura-central', 'llanura-norte', 'capital-azul-este']).toContain(
          event.provinceId,
        );
      }
    }
    expect(
      received(azulMessages).some((e) => e.type === 'armyArrived' && e.nationId === 'azul'),
    ).toBe(true);
    for (const message of rojoMessages) expect(JSON.stringify(message)).not.toContain('"rng"');

    // Mensajes: los privados solo los ven el destinatario y el remitente.
    await api('POST', `/games/${gameId}/messages`, azul, { to: 'verde', text: 'Plan secreto' });
    await api('POST', `/games/${gameId}/messages`, azul, { text: 'Hola a todos' });
    await api('POST', `/games/${gameId}/messages`, azul, { to: 'rojo', text: 'Paz?' });
    const forRojo = (await api('GET', `/games/${gameId}/messages`, rojo)).body as unknown as {
      text: string;
    }[];
    expect(forRojo.map((m) => m.text)).toEqual(['Hola a todos', 'Paz?']);
    const forAzul = (await api('GET', `/games/${gameId}/messages`, azul)).body as unknown[];
    expect(forAzul).toHaveLength(3);
    await until(() => rojoMessages.filter((m) => m.type === 'message').length === 2);
    expect(JSON.stringify(rojoMessages)).not.toContain('Plan secreto');
    // Quien no juega en la partida no ve nada.
    const outsider = await newPlayer('Otro');
    expect((await api('GET', `/games/${gameId}/state`, outsider)).status).toBe(403);
    expect((await api('GET', `/games/${gameId}/messages`, outsider)).status).toBe(403);
  });

  it('recupera los ticks perdidos tras un reinicio, por lotes', async () => {
    const { gameId } = await twoPlayers();
    await server.close();
    // "Apagado" 100 ticks; al arrancar, el bucle los recupera (lotes de 24).
    await rewind(gameId, 100);
    server = await buildServer(config, pool);
    await server.app.ready();
    server.startLoop();
    await until(async () => (await gameRow(gameId)).tick === 100);
    const game = await gameRow(gameId);
    expect(game.state.tick).toBe(100);
    // El último avance queda en su sitio (sin perder la fracción de tick en curso).
    const lag = Date.now() - (game.last_advance_at?.getTime() ?? 0);
    expect(lag).toBeLessThan(msPerTick(REALTIME.speed));
  });

  it('por turnos: avanza cuando todos confirman y al vencer el plazo', async () => {
    const turns = { mode: 'turns', ticksPerTurn: 6, turnSeconds: 3600, days: 10, seed: 3 };
    const { azul, rojo, gameId } = await twoPlayers(turns);
    expect((await api('POST', `/games/${gameId}/ready`, azul)).body).toEqual({
      ready: true,
      advancedTicks: 0,
    });
    await advanceDueGames(pool, server.hub, new Date(), 24);
    expect((await gameRow(gameId)).tick).toBe(0);
    expect((await api('POST', `/games/${gameId}/ready`, rojo)).body).toEqual({
      ready: true,
      advancedTicks: 6,
    });
    expect((await gameRow(gameId)).tick).toBe(6);
    expect((await playersOf(pool, gameId)).every((p) => !p.ready)).toBe(true);

    // Nadie confirma; vence el plazo.
    await pool.query("UPDATE games SET turn_deadline = now() - interval '1 second'");
    await advanceDueGames(pool, server.hub, new Date(), 24);
    const game = await gameRow(gameId);
    expect(game.tick).toBe(12);
    expect(game.turn_deadline?.getTime()).toBeGreaterThan(Date.now());
    expect((await api('POST', `/games/${gameId}/ready`, azul)).body['advancedTicks']).toBe(0);
  });

  it('con 1 humano y el resto bots la partida avanza y los bots juegan sin errores', async () => {
    const azul = await newPlayer('Ana');
    const gameId = await newGame(azul);
    await join(azul, gameId, 'azul');
    await api('POST', `/games/${gameId}/start`, azul);
    expect(Object.keys((await gameRow(gameId)).bots).sort()).toEqual([
      'gris',
      'negro',
      'rojo',
      'verde',
    ]);
    const initial = (await gameRow(gameId)).state;
    await rewind(gameId, 96);
    const events: GameEvent[] = [];
    for (;;) {
      const result = await advanceGame(pool, gameId, new Date(), 24);
      if (!result) break;
      events.push(...result.events);
    }
    const game = await gameRow(gameId);
    expect(game.tick).toBe(96);
    expect(events.filter((e) => e.type === 'orderRejected')).toEqual([]);
    // Los bots han dado órdenes: encolan acciones y mueven ejércitos.
    const acted = (state: GameState, id: string) =>
      state.nations[id]?.queues.research.length !== initial.nations[id]?.queues.research.length ||
      events.some((e) => e.type === 'actionCompleted' && e.nationId === id);
    expect(['rojo', 'verde', 'negro'].some((id) => acted(game.state, id))).toBe(true);
    // La memoria de los bots se guarda entre avances.
    expect(game.bots['rojo']?.memory).toBeDefined();
  });

  it('dos avances simultáneos de la misma partida no se pisan', async () => {
    const { gameId } = await twoPlayers();
    await rewind(gameId, 10);
    const now = new Date();
    const results = await Promise.all([
      advanceGame(pool, gameId, now, 100),
      advanceGame(pool, gameId, now, 100),
      advanceGame(pool, gameId, now, 100),
    ]);
    expect(results.map((r) => r?.ticks ?? 0).sort()).toEqual([0, 0, 10]);
    const game = await gameRow(gameId);
    expect(game.tick).toBe(10);
    expect(game.state.tick).toBe(10);
  });

  it('el token no aparece nunca en los logs (ni en la URL del WebSocket ni en cabeceras)', async () => {
    const lines: string[] = [];
    await restart({ LOG_LEVEL: 'info' }, { logStream: { write: (line) => lines.push(line) } });
    const { azul, gameId } = await twoPlayers();
    await api('GET', `/games/${gameId}/state`, azul);
    await order(azul, gameId, { type: 'move', armyId: 'azul-1', to: 'isla' });
    const messages = await socket(azul, gameId);
    await until(() => messages.length > 0);
    // Una conexión rechazada también se registra.
    await expect(server.app.injectWS(`/games/${gameId}/ws?token=${azul}x`)).rejects.toThrow();
    const log = lines.join('');
    expect(log).toContain('/ws?token=[oculto]');
    expect(log).toContain(`/games/${gameId}/state`);
    expect(log).not.toContain(azul);
    expect(log).not.toContain('Bearer');
  });

  it('protecciones: tamaño del cuerpo, peticiones por token y longitud de nombres y mensajes', async () => {
    await restart({ RATE_LIMIT_MAX: 5, BODY_LIMIT_BYTES: 2048 });
    const big = await api('POST', '/players', undefined, { name: 'x'.repeat(4000) });
    expect(big.status).toBe(413);
    const long = await api('POST', '/players', undefined, { name: 'x'.repeat(LIMITS.name + 1) });
    expect(long.status).toBe(400);

    const a = await newPlayer('Ana');
    const b = await newPlayer('Bea');
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await api('GET', '/games', a)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    const limited = await api('GET', '/games', a);
    expect(limited.body['error']).toMatch(/^Demasiadas peticiones/);
    // El límite es por token: otro jugador sigue pudiendo.
    expect((await api('GET', '/games', b)).status).toBe(200);

    await restart();
    const { azul, gameId } = await twoPlayers();
    const text = 'x'.repeat(LIMITS.message + 1);
    expect((await api('POST', `/games/${gameId}/messages`, azul, { text })).status).toBe(400);
  });

  it('una partida que termina pasa a finished, avisa a todos y rechaza órdenes', async () => {
    const { azul, gameId } = await twoPlayers({ ...REALTIME, days: 1 });
    const messages = await socket(azul, gameId);
    await rewind(gameId, 40);
    await advanceDueGames(pool, server.hub, new Date(), 24);
    const game = await gameRow(gameId);
    expect(game.status).toBe('finished');
    expect(game.tick).toBe(24);
    expect(game.state.result?.reason).toBe('time');
    await until(() => messages.some((m) => m.type === 'status' && m.status === 'finished'));
    const status = messages.find((m) => m.type === 'status');
    expect(status).toMatchObject({ status: 'finished', result: { reason: 'time' } });
    const response = await order(azul, gameId, { type: 'stop', armyId: 'azul-1' });
    expect(response).toEqual({ status: 409, body: { error: 'La partida no está en curso' } });
    // Terminada la partida, puede unirse a otra.
    const other = await newGame(azul);
    await join(azul, other, 'rojo');
    expect((await api('GET', '/players/me', azul)).body['gameId']).toBe(other);
  });
});
