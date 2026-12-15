# chavales

Web móvil para grupos de amigos: un minijuego al día, 3 intentos para todos y un ranking con gemas.

## Arrancar

```
npm install
npm run dev          # http://localhost:5173
npm run dev:movil    # para abrirlo desde el móvil en la misma wifi
```

Sin claves en `.env` usa un servidor simulado en el navegador (`?reset` borra los datos de prueba,
`?rapido` quita la espera). Con claves de Supabase (ver `.env.example`) usa el servidor real.
`VITE_SIMULADO=1` fuerza el simulado.

## Carpetas

- `src/screens/` pantallas · `src/api/` datos (`supabase.ts` real, `mock.ts` simulado)
- `src/games/` minijuegos. Cómo añadir uno: [src/games/README.md](src/games/README.md)
- `supabase/migrations/` base de datos y reglas · `supabase/functions/send-push/` envío de avisos
- `supabase/cron-dias.sql` cambio de día automático · `supabase/cron-avisos.sql` envío de avisos

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run build` | comprueba tipos y genera `dist/` |
| `npm run test:db` | prueba las reglas del SQL en un Postgres en memoria |
| `npm test` | prueba las pantallas: la app entera en un navegador simulado contra el servidor simulado |
| `npm run games:sync` | actualiza `supabase/games.sql` tras añadir o cambiar un juego |
| `npm run db:bundle` | genera `supabase/instalar.sql` para una instalación desde cero |
| `npm run push:keys` | genera las claves de los avisos (la privada, solo en Supabase) |
| `npm run icons` | regenera los iconos PNG desde los SVG de `public/` |
