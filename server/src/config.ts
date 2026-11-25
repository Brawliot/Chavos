import { existsSync } from 'node:fs';
import { z } from 'zod';

const Env = z.object({
  PORT: z.coerce.number().int().min(0).default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().default('postgres://juego:juego@localhost:5432/juego'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Cada cuánto revisa el bucle las partidas activas. */
  LOOP_INTERVAL_MS: z.coerce.number().int().positive().default(2000),
  /** Ticks como mucho por transacción al avanzar (los atrasos se recuperan por lotes). */
  TICKS_PER_BATCH: z.coerce.number().int().positive().default(24),
  /** Tamaño máximo del cuerpo de una petición. */
  BODY_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(64 * 1024),
  /** Peticiones como mucho por token (o por IP, sin token) en cada ventana. */
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
});

export type Config = z.infer<typeof Env>;

/** Lee la configuración del entorno (y de un .env en la carpeta actual, si existe). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env');
  return Env.parse(env);
}
