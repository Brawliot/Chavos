# Servidor

`server/` es autoritativo y no contiene reglas del juego: solo usa de `@juego/shared` `createGame`,
`playTick` (que aplica órdenes, hace decidir a los bots y avanza un tick con `applyOrders` y
`runTick`), `validateOrder`, `viewFor` y `eventsFor`. Fastify + `@fastify/websocket`, entrada
validada con zod, PostgreSQL con `pg` (sin ORM).

## Configuración

Variables de entorno (ver [`server/.env.example`](../server/.env.example); se lee también un `.env`
de la carpeta actual): `PORT`, `HOST`, `DATABASE_URL`, `LOG_LEVEL`, `LOOP_INTERVAL_MS` (cada cuánto
revisa el bucle las partidas, 2000), `TICKS_PER_BATCH` (ticks como mucho por transacción, 24),
`BODY_LIMIT_BYTES` (64 KB), `RATE_LIMIT_MAX` y `RATE_LIMIT_WINDOW_MS` (600 peticiones por minuto).
Los tests usan `TEST_DATABASE_URL` (por defecto la base `juego_test` del docker-compose, que crean
si no existe y vacían entre tests).

```sh
docker compose up -d
npm run migrate -w @juego/server   # aplica server/migrations/*.sql (también al arrancar)
npm run dev -w @juego/server
npm run smoke -w @juego/server     # 2 clientes falsos juegan 5 días por HTTP y WebSocket
```

## Protecciones y logs

- **Cuerpo:** como mucho `BODY_LIMIT_BYTES` (413 si se pasa).
- **Peticiones:** como mucho `RATE_LIMIT_MAX` por token en cada `RATE_LIMIT_WINDOW_MS` (por IP si
  no hay token), con `@fastify/rate-limit`; si se pasa, 429.
- **Longitudes:** nombre de 1 a 32 caracteres; mensaje de chat de 1 a 1000.
- **Logs:** el token no aparece nunca. El serializador de peticiones solo registra método, URL e IP,
  y en la URL cambia `?token=…` (WebSocket) por `?token=[oculto]`; la cabecera `Authorization`
  está además en `redact`.

## Datos

Migraciones numeradas en [`server/migrations`](../server/migrations); `schema_migrations` guarda las
aplicadas.

- `players`: token (UUID), nombre, partida, nación y si ha confirmado el turno.
- `games`: escenario, `config` (modo, velocidad o ticks por turno y plazo, `maxTick`, semilla),
  `state` (estado completo), `bots` (personalidad y memoria de cada bot), tick, último avance,
  plazo del turno, estado (`lobby`, `running`, `finished`) y creador.
  - `state` es `json`. Desde que el motor no depende del orden de las claves (ver "Orden canónico"
    en simulacion.md), `jsonb` también serviría.
- `orders`: registro completo de órdenes (también las rechazadas), con el tick en que llegaron, el
  resultado de `validateOrder` y el tick en que se aplicaron. Sirve para reproducir una partida.
- `messages`: chat diplomático (para una nación o para todos).

## Identidad

`POST /players { name }` devuelve un token. Se envía en cada petición como
`Authorization: Bearer <token>` (en el WebSocket, como `?token=`, porque el navegador no puede
poner cabeceras). Un jugador está en una partida.

## API

| Petición                    | Qué hace                                                                     |
| --------------------------- | ---------------------------------------------------------------------------- |
| `POST /players`             | crea un jugador → `{ playerId, token, name }`                                |
| `POST /games`               | crea una partida: `{ scenario: 'test', settings }` (ver abajo)               |
| `GET /games`                | partidas en lobby, con sus jugadores y naciones jugables libres              |
| `POST /games/:id/join`      | `{ nationId }`: unirse con una nación jugable libre                          |
| `POST /games/:id/start`     | empezar (solo el creador); el resto de naciones las llevan bots              |
| `GET /games/:id/state`      | `viewFor` del jugador, su nación, configuración, tick y estado de la partida |
| `POST /games/:id/orders`    | `{ order }`: 202 si es válida (se aplica en el siguiente tick); 400 si no    |
| `POST /games/:id/ready`     | confirmar el turno (modo por turnos)                                         |
| `POST /games/:id/messages`  | `{ to?, text }`: mensaje a una nación o a todas                              |
| `GET /games/:id/messages`   | los mensajes públicos y los suyos (`?after=id` para los nuevos)              |
| `GET /games/:id/ws?token=…` | WebSocket de la partida                                                      |

`settings`: `{ mode: 'realtime', speed: 1 | 2 | 4 | 8 | 12, days, seed? }` (días de juego por día
real) o `{ mode: 'turns', ticksPerTurn, turnSeconds, days, seed? }`.

Errores: `{ error }` con 400 (datos inválidos u orden rechazada, con el mensaje de `validateOrder`,
que no revela nada que la nación no vea), 401 (sin token o desconocido), 403 (no es el creador o no
juega en la partida), 404 (partida desconocida) y 409 (conflicto: nación ocupada, partida ya
empezada o que no está en curso).

Las órdenes se validan contra el estado con las órdenes pendientes ya aplicadas (el estado en el que
se aplicarán). Al aplicarse se vuelven a validar; si ya no son válidas, el jugador recibe el evento
`orderRejected`.

## WebSocket

Mensajes del servidor (JSON):

- `{ type: 'state', tick, view, events }`: al conectarse (sin eventos) y tras cada avance. `view` es
  su `viewFor` y `events`, los del avance filtrados con `eventsFor`. Nunca el estado completo ni
  eventos sin filtrar.
- `{ type: 'status', status, result }`: la partida empieza o termina (con el resultado, público).
- `{ type: 'message', message }`: chat nuevo para él (público, para su nación o suyo).

## Avance

- **Un solo bucle** (`startLoop`) revisa las partidas en curso cada `LOOP_INTERVAL_MS`; cada pasada
  empieza al terminar la anterior. También corre nada más arrancar.
- **Tiempo real:** los ticks pendientes salen de la hora del último avance y la velocidad (sin
  fiarse de temporizadores): tras un reinicio se recuperan todos los perdidos. El último avance se
  adelanta lo que valen los ticks jugados, así no se pierde la fracción de tick en curso.
- **Por turnos:** un turno de `ticksPerTurn` ticks cuando todos los humanos confirman (se comprueba
  al confirmar, sin esperar al bucle) o cuando vence el plazo; se reinician las confirmaciones.
- **Cada avance** es una transacción con la fila de la partida bloqueada (`SELECT … FOR UPDATE`): dos
  avances a la vez se ponen en fila y el segundo ya no encuentra ticks. En ella se aplican las
  órdenes pendientes (en el primer tick, en el orden de llegada), se juegan los ticks con `playTick`
  (los bots deciden con su `viewFor` cuando les toca, igual que en el simulador) y se guardan el
  estado completo, los bots y las órdenes aplicadas.
- **Por lotes:** en tiempo real, como mucho `TICKS_PER_BATCH` ticks por transacción, cediendo el
  control entre lotes.
- **Fin:** con `state.result` la partida pasa a `finished`, se envía el resultado a todos y se
  rechazan las órdenes (409).
