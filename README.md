# JuegoChavales

Juego de estrategia multijugador de la Segunda Guerra Mundial (PWA). Monorepo con npm workspaces:

- `shared/` — lógica del juego (simulación, tipos, datos). Sin dependencias de navegador ni de Node.
- `server/` — Node.js 22+, Fastify + WebSocket. Autoritativo.
- `client/` — PWA con Vite + TypeScript.

## Arrancar

Requisitos: Node.js 22+ y Docker.

```sh
npm install
docker compose up -d   # PostgreSQL 16 en localhost:5432 (usuario/contraseña/bd: juego)
npm run dev            # servidor en :3000 (aplica las migraciones al arrancar) y cliente en :5173
```

`npm test` necesita el PostgreSQL del docker-compose: los tests del servidor usan la base
`juego_test` (la crean si no existe). Servidor: [docs/servidor.md](docs/servidor.md). Cliente: [docs/cliente.md](docs/cliente.md).

## Scripts

| Script              | Qué hace                                                   |
| ------------------- | ---------------------------------------------------------- |
| `npm run dev`       | Servidor y cliente en modo watch                           |
| `npm run build`     | Compila servidor (`server/dist`) y cliente (`client/dist`) |
| `npm test`          | Vitest en los tres paquetes                                |
| `npm run lint`      | ESLint + Prettier (comprobación)                           |
| `npm run typecheck` | `tsc --noEmit` en cada paquete                             |

`shared/` se consume como código TypeScript fuente (`@juego/shared`); no necesita build propio.
