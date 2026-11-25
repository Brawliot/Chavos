/**
 * Prueba de humo: arranca el servidor (con DATABASE_URL), crea una partida por turnos y la juegan
 * dos jugadores falsos como clientes reales: reciben su vista por WebSocket, deciden con la lógica
 * de los bots, envían sus órdenes por HTTP y confirman el turno. Comprueba que no hay errores ni
 * filtraciones (nada de otra nación que no deba ver).
 *
 * Uso: npm run smoke -w @juego/server [-- --days 5]
 */
import {
  createMemory,
  decide,
  PERSONALITIES,
  type GameEvent,
  type GameView,
  type Personality,
} from '@juego/shared';
import { buildServer } from '../src/app';
import { loadConfig } from '../src/config';
import { createPool, migrate } from '../src/db';
import type { ServerMessage } from '../src/hub';

const daysIndex = process.argv.indexOf('--days');
const DAYS = daysIndex >= 0 ? Number(process.argv[daysIndex + 1]) : 5;
const TICKS_PER_TURN = 6;

const config = { ...loadConfig(), PORT: 0, LOG_LEVEL: 'warn' as const, LOOP_INTERVAL_MS: 500 };
const pool = createPool(config.DATABASE_URL);
await migrate(pool);
const server = await buildServer(config, pool);
await server.app.listen({ port: 0, host: '127.0.0.1' });
server.startLoop();
const address = server.app.server.address();
const port = typeof address === 'object' && address ? address.port : 0;
const base = `http://127.0.0.1:${port}`;

const errors: string[] = [];
const leaks: string[] = [];

async function call<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${data.error ?? ''}`);
  return data;
}

/** Eventos que solo puede recibir su propia nación. */
const PRIVATE = new Set<GameEvent['type']>([
  'orderRejected',
  'actionCompleted',
  'actionsCancelled',
  'techResearched',
  'intelReport',
]);

/** Lo que una vista nunca puede contener de otra nación. */
function checkView(view: GameView, me: string): void {
  if (view.nationId !== me) leaks.push(`vista de ${view.nationId} enviada a ${me}`);
  for (const nation of Object.values(view.nations)) {
    if (nation.id !== me && (nation.resources !== null || nation.queues !== null)) {
      leaks.push(`${me} ve recursos o colas de ${nation.id}`);
    }
  }
  for (const army of Object.values(view.armies)) {
    if (army.owner !== me && army.full !== null) leaks.push(`${me} ve la ruta de ${army.id}`);
  }
  if ('rng' in view) leaks.push(`${me} recibe el RNG`);
}

function checkEvents(events: GameEvent[], me: string): void {
  for (const event of events) {
    if (PRIVATE.has(event.type) && 'nationId' in event && event.nationId !== me) {
      leaks.push(`${me} recibe ${event.type} de ${event.nationId}`);
    }
  }
}

interface Client {
  name: string;
  nation: string;
  personality: Personality;
  token: string;
  turns: number;
  orders: number;
  rejectedAtApply: number;
  lastTick: number;
  done: Promise<void>;
}

async function newClient(name: string, personality: Personality): Promise<Client> {
  const { token } = await call<{ token: string }>('POST', '/players', undefined, { name });
  return {
    name,
    nation: '',
    personality,
    token,
    turns: 0,
    orders: 0,
    rejectedAtApply: 0,
    lastTick: -1,
    done: Promise.resolve(),
  };
}

/** Juega por WebSocket hasta el tick final: en cada vista nueva, decide, envía y confirma. */
function play(client: Client, gameId: string, finalTick: number): Promise<void> {
  const memory = createMemory();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/games/${gameId}/ws?token=${client.token}`);
  return new Promise((resolve, reject) => {
    let queue = Promise.resolve();
    ws.addEventListener('error', () => reject(new Error(`${client.name}: error de WebSocket`)));
    ws.addEventListener('message', (message) => {
      const data = JSON.parse(String(message.data)) as ServerMessage;
      if (data.type === 'status' && data.status === 'finished') {
        ws.close();
        resolve();
        return;
      }
      if (data.type !== 'state') return;
      checkView(data.view, client.nation);
      checkEvents(data.events, client.nation);
      client.rejectedAtApply += data.events.filter((e) => e.type === 'orderRejected').length;
      if (data.tick >= finalTick) {
        ws.close();
        resolve();
        return;
      }
      if (data.tick <= client.lastTick) return;
      client.lastTick = data.tick;
      // Un turno cada vez, en orden.
      queue = queue.then(async () => {
        const orders = decide(data.view, PERSONALITIES[client.personality], 1, memory);
        for (const order of orders) {
          try {
            await call('POST', `/games/${gameId}/orders`, client.token, { order });
            client.orders++;
          } catch (error) {
            errors.push(`${client.name}: ${(error as Error).message} ${JSON.stringify(order)}`);
          }
        }
        client.turns++;
        await call('POST', `/games/${gameId}/ready`, client.token).catch((error: Error) =>
          errors.push(`${client.name}: ${error.message}`),
        );
      });
    });
  });
}

const start = performance.now();
const ana = await newClient('Ana', 'aggressive');
const rui = await newClient('Rui', 'defensive');
const { gameId } = await call<{ gameId: string }>('POST', '/games', ana.token, {
  scenario: 'test',
  settings: { mode: 'turns', ticksPerTurn: TICKS_PER_TURN, turnSeconds: 60, days: 60, seed: 11 },
});
ana.nation = 'azul';
rui.nation = 'rojo';
await call('POST', `/games/${gameId}/join`, ana.token, { nationId: 'azul' });
await call('POST', `/games/${gameId}/join`, rui.token, { nationId: 'rojo' });
await call('POST', `/games/${gameId}/start`, ana.token);
// Chat: un mensaje privado de azul a verde (bot) no debe llegar a rojo.
await call('POST', `/games/${gameId}/messages`, ana.token, { to: 'verde', text: 'secreto' });
const seenByRui = await call<{ text: string }[]>('GET', `/games/${gameId}/messages`, rui.token);
if (seenByRui.some((m) => m.text === 'secreto')) leaks.push('rojo lee un mensaje privado ajeno');

const finalTick = DAYS * 24;
await Promise.all([play(ana, gameId, finalTick), play(rui, gameId, finalTick)]);

const { tick, status } = await call<{ tick: number; status: string }>(
  'GET',
  `/games/${gameId}/state`,
  ana.token,
);
await server.close();
await pool.end();

console.log(
  `Partida ${gameId}: tick ${tick} (${status}) en ${Math.round(performance.now() - start)} ms`,
);
for (const c of [ana, rui]) {
  console.log(
    `  ${c.name} (${c.nation}, ${c.personality}): ${c.turns} turnos, ${c.orders} órdenes aceptadas, ` +
      `${c.rejectedAtApply} rechazadas al aplicarse`,
  );
}
console.log(`Errores: ${errors.length}. Filtraciones: ${leaks.length}.`);
for (const line of [...errors, ...leaks].slice(0, 20)) console.log(`  ${line}`);
if (tick < finalTick || errors.length > 0 || leaks.length > 0) process.exit(1);
