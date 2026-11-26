# Cliente

PWA sin framework de UI (TypeScript, DOM y, más adelante, Canvas). No contiene reglas del juego:
envía órdenes y muestra la vista (`viewFor`) y los eventos (`eventsFor`) que recibe del servidor.

```sh
docker compose up -d
npm run dev    # servidor en :3000 y cliente en :5173 (también desde un móvil de la red local)
```

En desarrollo, Vite pasa `/api` (HTTP y WebSocket) al servidor (`API_TARGET`, por defecto
`http://localhost:3000`), así que el cliente usa siempre su mismo origen. Fuera de desarrollo, la
dirección del servidor se da con `VITE_API_URL`.

Para probar con dos jugadores en un mismo PC hacen falta dos orígenes distintos (la sesión se
guarda en `localStorage`, que es por origen): por ejemplo `http://localhost:5173` y
`http://127.0.0.1:5173`.

## Estructura (`client/src`)

| Archivo      | Qué hace                                                                      |
| ------------ | ----------------------------------------------------------------------------- |
| `main.ts`    | pinta la pantalla actual y la cambia cuando cambia `state.screen`             |
| `state.ts`   | estado de la aplicación con suscripción a cambios, y funciones puras sobre él |
| `actions.ts` | flujos: llaman a la API, guardan el resultado y cambian de pantalla           |
| `api.ts`     | una función por endpoint; los errores son `ApiError` con un mensaje legible   |
| `socket.ts`  | WebSocket de la partida con reconexión (espera creciente hasta 30 s)          |
| `storage.ts` | token y nombre en `localStorage` (con try/catch)                              |
| `format.ts`  | presentación: fecha de juego, recursos, configuración y texto de cada evento  |
| `nations.ts` | descripciones breves de las naciones                                          |
| `screens/`   | inicio, lobby, crear partida, unirse, sala de espera y partida (provisional)  |
| `ui/`        | `h()` para crear elementos y componentes pequeños (botón, campo, selector...) |
| `styles/`    | estilos con variables CSS                                                     |

- **Pantallas:** cada una recibe dónde pintarse y anota lo que hay que limpiar al salir
  (suscripciones y temporizadores). `watch` repinta una parte cuando cambia lo que la afecta.
- **Tiempo real:** el WebSocket de la partida se abre en la sala de espera y sigue en la partida.
  Al reconectar se vuelve a pedir el estado completo (`GET /games/:id/state`). El indicador de
  conexión está en la cabecera.
- **Fecha de juego:** el tick 0 es el 1 de septiembre de 1939 a las 06:00 (1 tick = 1 hora).
- **Estilo:** documento militar de los años 40 (papel, tinta, sellos y máquina de escribir), con
  tipografías del sistema. Mobile-first: los controles miden al menos 48 px.
