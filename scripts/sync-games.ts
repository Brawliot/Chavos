// Genera supabase/games.sql a partir de src/games/*/meta.ts, para que la base de datos
// tenga los mismos juegos y límites que la app. Una sola fuente: las carpetas de juegos.
//
//   npm run games:sync     escribe el archivo
//   npm run games:check    falla si el archivo no está al día (para pruebas y despliegue)

import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateMeta, type GameMeta } from '../src/games/sdk';

const ROOT = join(import.meta.dirname, '..');
const GAMES_DIR = join(ROOT, 'src', 'games');
const OUT = join(ROOT, 'supabase', 'games.sql');

function sqlText(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

export async function loadMetas(): Promise<GameMeta[]> {
  const metas: GameMeta[] = [];
  const problems: string[] = [];
  for (const folder of readdirSync(GAMES_DIR, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const metaPath = join(GAMES_DIR, folder.name, 'meta.ts');
    if (!existsSync(metaPath)) {
      problems.push(`${folder.name}: falta meta.ts`);
      continue;
    }
    if (!existsSync(join(GAMES_DIR, folder.name, 'game.ts'))) problems.push(`${folder.name}: falta game.ts`);
    const meta = (await import(pathToFileURL(metaPath).href)).default as GameMeta;
    for (const e of validateMeta(meta, folder.name)) problems.push(`${folder.name}: ${e}`);
    metas.push(meta);
  }
  if (problems.length) {
    throw new Error(`Hay juegos con errores:\n - ${problems.join('\n - ')}`);
  }
  return metas.sort((a, b) => a.id.localeCompare(b.id));
}

export function gamesSql(metas: GameMeta[]): string {
  const rows = metas.map(
    (m) =>
      `  (${sqlText(m.id)}, ${sqlText(m.name)}, ${m.score.min}, ${m.score.max}, ${m.maxSeconds}, ${
        m.score.better === 'lower'
      }, ${m.active !== false})`,
  );
  return `-- GENERADO con "npm run games:sync" a partir de src/games/*/meta.ts. No editar a mano.
-- Se aplica después de las migraciones. Se puede ejecutar varias veces.

insert into public.games (id, name, min_points, max_points, max_seconds, lower_is_better, active) values
${rows.join(',\n')}
on conflict (id) do update set
  name = excluded.name,
  min_points = excluded.min_points,
  max_points = excluded.max_points,
  max_seconds = excluded.max_seconds,
  lower_is_better = excluded.lower_is_better,
  active = excluded.active;

-- Los juegos que ya no existen en la app se desactivan (su historial se conserva)
update public.games set active = false
where id not in (${metas.map((m) => sqlText(m.id)).join(', ')});
`;
}

async function main(): Promise<void> {
  const sql = gamesSql(await loadMetas());
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
    if (current.replace(/\r\n/g, '\n') !== sql) {
      console.error('supabase/games.sql no está al día. Ejecuta: npm run games:sync');
      process.exit(1);
    }
    console.log('supabase/games.sql al día');
    return;
  }
  writeFileSync(OUT, sql);
  console.log(`supabase/games.sql actualizado`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
