// Junta las migraciones y el catálogo de juegos en supabase/instalar.sql,
// para pegarlo de una vez en el SQL Editor de Supabase (solo la primera instalación).
//   npm run db:bundle

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', 'supabase');
const dir = join(root, 'migrations');
const parts = readdirSync(dir)
  .sort()
  .map((f) => `-- >>> migrations/${f}\n${readFileSync(join(dir, f), 'utf8')}`);
parts.push(`-- >>> games.sql\n${readFileSync(join(root, 'games.sql'), 'utf8')}`);

writeFileSync(
  join(root, 'instalar.sql'),
  `-- GENERADO con "npm run db:bundle". Instalación completa desde cero, en una base de datos vacía.\n\nbegin;\n\n${parts.join('\n\n')}\n\ncommit;\n`,
);
console.log('supabase/instalar.sql listo');
