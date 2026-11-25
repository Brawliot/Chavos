import {
  playTick,
  type GameEvent,
  type GameState,
  type NationOrder,
  type Order,
} from '@juego/shared';
import { transaction, type Pool } from './db';
import { getGame, msPerTick, playersOf, type GameRow, type GameStatus } from './games';
import type { Hub } from './hub';

export interface Advanced {
  gameId: string;
  ticks: number;
  state: GameState;
  events: GameEvent[];
  status: GameStatus;
  /** Quedan ticks atrasados (tiempo real): hay que volver a avanzar. */
  behind: boolean;
}

/**
 * Ticks que tocan ahora. Tiempo real: los que caben desde el último avance según la velocidad
 * (sin fiarse de ningún temporizador: tras un reinicio salen todos los perdidos). Por turnos: un
 * turno si todos los humanos han confirmado o ha vencido el plazo.
 */
function dueTicks(game: GameRow, allReady: boolean, now: Date): number {
  const config = game.config;
  const left = config.maxTick - game.tick;
  if (config.mode === 'realtime') {
    const since = now.getTime() - (game.last_advance_at?.getTime() ?? now.getTime());
    return Math.max(0, Math.min(left, Math.floor(since / msPerTick(config.speed))));
  }
  const expired = game.turn_deadline !== null && now >= game.turn_deadline;
  return allReady || expired ? Math.min(left, config.ticksPerTurn) : 0;
}

/**
 * Avanza una partida lo que le toque (como mucho `maxTicks` en tiempo real), en una transacción
 * con la fila bloqueada (SELECT ... FOR UPDATE): dos avances a la vez se ponen en fila y el
 * segundo ya no encuentra ticks pendientes. Las órdenes de los jugadores pendientes se aplican
 * en el primer tick, en el orden en que llegaron; los bots deciden con playTick (la misma lógica
 * que el simulador). Guarda el estado completo en la misma transacción.
 */
export async function advanceGame(
  pool: Pool,
  gameId: string,
  now: Date,
  maxTicks: number,
): Promise<Advanced | null> {
  return transaction(pool, async (client) => {
    const game = await getGame(client, gameId, true);
    if (!game || game.status !== 'running') return null;
    const humans = (await playersOf(client, gameId)).filter((p) => p.nation_id !== null);
    const allReady = humans.length > 0 && humans.every((p) => p.ready);
    const due = dueTicks(game, allReady, now);
    if (due === 0) return null;
    const ticks = game.config.mode === 'realtime' ? Math.min(due, maxTicks) : due;

    const { rows: pending } = await client.query<{
      id: string;
      nation_id: string;
      order_data: Order;
    }>(
      `SELECT id, nation_id, order_data FROM orders
       WHERE game_id = $1 AND applied_tick IS NULL AND (validation->>'ok')::boolean
       ORDER BY id`,
      [gameId],
    );
    const orders: NationOrder[] = pending.map((o) => ({
      nationId: o.nation_id,
      order: o.order_data,
    }));

    const { state, bots: roster } = game;
    const startTick = state.tick;
    const events: GameEvent[] = [];
    for (let i = 0; i < ticks && state.result === null; i++) {
      events.push(...playTick(state, roster, i === 0 ? orders : [], game.config.seed));
    }
    const advanced = state.tick - startTick;
    const status: GameStatus = state.result ? 'finished' : 'running';

    if (pending.length > 0) {
      await client.query('UPDATE orders SET applied_tick = $2 WHERE id = ANY($1::bigint[])', [
        pending.map((o) => o.id),
        startTick,
      ]);
    }
    const config = game.config;
    const lastAdvance =
      config.mode === 'realtime'
        ? new Date((game.last_advance_at ?? now).getTime() + advanced * msPerTick(config.speed))
        : now;
    const deadline =
      config.mode === 'turns' ? new Date(now.getTime() + config.turnSeconds * 1000) : null;
    await client.query(
      `UPDATE games SET state = $2::json, bots = $3::jsonb, tick = $4, last_advance_at = $5,
       turn_deadline = $6, status = $7 WHERE id = $1`,
      [
        gameId,
        JSON.stringify(state),
        JSON.stringify(roster),
        state.tick,
        lastAdvance,
        deadline,
        status,
      ],
    );
    if (config.mode === 'turns') {
      await client.query('UPDATE players SET ready = false WHERE game_id = $1', [gameId]);
    }
    return {
      gameId,
      ticks: advanced,
      state,
      events,
      status,
      behind: status === 'running' && config.mode === 'realtime' && due > ticks,
    };
  });
}

/** Envía a cada jugador conectado su vista y sus eventos; si ha terminado, el resultado. */
export function notify(hub: Hub, result: Advanced): void {
  hub.sendState(result.gameId, result.state, result.events);
  if (result.status === 'finished') hub.sendStatus(result.gameId, 'finished', result.state.result);
}

/**
 * Avanza una partida hasta ponerla al día, por lotes de `maxTicks` (cada lote en su transacción,
 * cediendo el control entre lotes para no bloquear el servidor), y avisa a sus jugadores.
 */
export async function catchUp(
  pool: Pool,
  hub: Hub,
  gameId: string,
  now: Date,
  maxTicks: number,
): Promise<number> {
  let total = 0;
  for (;;) {
    const result = await advanceGame(pool, gameId, now, maxTicks);
    if (!result) return total;
    total += result.ticks;
    notify(hub, result);
    if (!result.behind) return total;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Una pasada del bucle: avanza todas las partidas en curso que tengan ticks pendientes. */
export async function advanceDueGames(
  pool: Pool,
  hub: Hub,
  now: Date,
  maxTicks: number,
): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    "SELECT id FROM games WHERE status = 'running' ORDER BY id",
  );
  for (const { id } of rows) await catchUp(pool, hub, id, now, maxTicks);
}

/**
 * Bucle único: revisa las partidas activas cada `intervalMs` (y nada más arrancar, para recuperar
 * los ticks perdidos durante un reinicio). Cada pasada empieza cuando termina la anterior.
 * Devuelve la función que lo para (espera a que termine la pasada en curso).
 */
export function startLoop(
  pool: Pool,
  hub: Hub,
  intervalMs: number,
  maxTicks: number,
  onError: (error: unknown) => void,
): () => Promise<void> {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  const run = () => {
    current = advanceDueGames(pool, hub, new Date(), maxTicks)
      .catch(onError)
      .finally(() => {
        if (!stopped) timer = setTimeout(run, intervalMs);
      });
  };
  run();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await current;
  };
}
