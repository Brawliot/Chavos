import { buildServer } from './app';
import { loadConfig } from './config';
import { createPool, migrate } from './db';

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
await migrate(pool);
const server = await buildServer(config, pool);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.app.log.info(`${signal}: cerrando`);
    void server
      .close()
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
}

await server.app.listen({ port: config.PORT, host: config.HOST });
server.startLoop();
