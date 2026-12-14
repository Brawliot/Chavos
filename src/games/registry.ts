// Registro automático: cualquier carpeta src/games/<id>/ con meta.ts y game.ts aparece sola.

import { validateMeta, type GameMeta, type GameModule } from './sdk';

const metas = import.meta.glob<GameMeta>('./*/meta.ts', { eager: true, import: 'default' });
const modules = import.meta.glob<GameModule>('./*/game.ts', { import: 'default' });

function folderOf(path: string): string {
  return path.split('/')[1];
}

const list: GameMeta[] = [];
for (const [path, meta] of Object.entries(metas)) {
  const folder = folderOf(path);
  const errors = validateMeta(meta, folder);
  if (!modules[`./${folder}/game.ts`]) errors.push('falta game.ts');
  if (errors.length) {
    console.error(`Juego "${folder}" no válido:\n - ${errors.join('\n - ')}`);
    continue;
  }
  list.push(meta);
}
list.sort((a, b) => a.name.localeCompare(b.name, 'es'));

/** Todos los juegos registrados (activos o no) */
export const ALL_GAMES: readonly GameMeta[] = list;

/** Los que se pueden elegir al crear un grupo */
export const GAMES: readonly GameMeta[] = list.filter((g) => g.active !== false);

/** Ficha de un juego. Si el servidor tiene uno que esta versión no conoce, devuelve un sustituto. */
export function gameMeta(id: string): GameMeta & { unknown?: boolean } {
  return (
    list.find((g) => g.id === id) ?? {
      id,
      name: 'Juego nuevo',
      icon: 'ti-refresh-alert',
      color: '#5f5e5a',
      description: 'Actualiza la app para jugar a este juego.',
      score: { better: 'higher', format: 'points', min: 0, max: 1 },
      maxSeconds: 60,
      unknown: true,
    }
  );
}

export async function loadGame(id: string): Promise<GameModule> {
  const load = modules[`./${id}/game.ts`];
  if (!load) throw new Error(`game_not_found:${id}`);
  return load();
}
