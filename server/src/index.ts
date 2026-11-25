import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { GAME_NAME } from '@juego/shared';

const port = Number(process.env.PORT ?? 3000);

const app = Fastify({ logger: true });
await app.register(websocket);

app.get('/health', async () => ({ ok: true }));

await app.listen({ port, host: '0.0.0.0' });
app.log.info(`${GAME_NAME} server listo`);
