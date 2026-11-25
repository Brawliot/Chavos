/**
 * Aplica las migraciones pendientes de server/migrations a DATABASE_URL.
 * Uso: npm run migrate -w @juego/server
 */
import { loadConfig } from '../src/config';
import { createPool, migrate } from '../src/db';

const pool = createPool(loadConfig().DATABASE_URL);
try {
  const applied = await migrate(pool);
  console.log(applied.length > 0 ? `Aplicadas: ${applied.join(', ')}` : 'Nada que aplicar');
} finally {
  await pool.end();
}
