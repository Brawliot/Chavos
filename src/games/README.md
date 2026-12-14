# Cómo añadir un juego

Un juego es una carpeta dentro de `src/games/` con dos archivos. No hay que tocar nada más de la app:
se registra solo y aparece al crear grupos, en el modo al azar y en la zona de pruebas.

## 1. Crea la carpeta

`src/games/mi-juego/` (el nombre de la carpeta es el id del juego: minúsculas, números y guiones).

## 2. `meta.ts`: la ficha del juego

```ts
import { defineMeta } from '../sdk';

export default defineMeta({
  id: 'mi-juego', // igual que la carpeta
  name: 'Mi juego',
  icon: 'ti-star', // cualquier icono de https://tabler.io/icons
  color: '#378add',
  description: 'Reglas en una o dos frases.',
  score: {
    better: 'higher', // 'higher' = gana quien más hace; 'lower' = quien menos (tiempo, golpes)
    format: 'points', // 'points' | 'time' (en milisegundos) | 'strokes'
    min: 0, // límites que comprueba el servidor contra trampas (enteros)
    max: 500,
  },
  maxSeconds: 120, // pasado este tiempo la partida se cierra sola con la peor puntuación
});
```

Este archivo solo lleva datos: nada de `document`, `window` ni imports de imágenes o CSS.

## 3. `game.ts`: el juego

```ts
import { defineGame } from '../sdk';

export default defineGame({
  mount(el, ctx) {
    // Pinta lo que quieras dentro de `el` (ocupa toda el área de juego).
    // ctx.random()       aleatorio repetible: todo el grupo juega el mismo nivel ese día
    // ctx.setScore(n)    marcador en vivo de la barra superior (opcional)
    // ctx.finish(n)      termina la partida con su puntuación final (entero)
    // ctx.practice       true si es el intento de prueba

    return {
      destroy() {
        // quita eventos, temporizadores y animaciones
      },
      pause() {}, // opcional: el jugador ha cambiado de app
      resume() {}, // opcional
    };
  },
});
```

La app se encarga de todo lo demás: la cuenta atrás 3-2-1, la barra con el botón de salir,
el tiempo máximo, guardar la puntuación, el resultado, el ranking y las gemas.

## 4. Pruébalo

Con `npm run dev`, abre `http://localhost:5173/#/dev`: salen todos los juegos y se juegan sin gastar
intentos. `#/dev/mi-juego?semilla=123` repite siempre la misma partida.

## 5. Conéctalo con el servidor

```
npm run games:sync
```

Actualiza `supabase/games.sql` con los límites del juego. `npm run test:db` avisa si se te olvida.

Ejemplos completos: `toques/` (más es mejor) y `reflejos/` (menos es mejor, tiempo).
