/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

// Número de versión de cada compilación. La app lo compara con /version.json para saber si hay una nueva.
const BUILD_ID = new Date()
  .toISOString()
  .replace(/[-:TZ.]/g, '')
  .slice(0, 14);

export default defineConfig(({ command, mode }) => {
  // Una versión publicada sin las claves de Supabase usaría el servidor simulado sin avisar: mejor fallar.
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  if (command === 'build' && env.VITE_SIMULADO !== '1' && (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_KEY)) {
    throw new Error('Faltan VITE_SUPABASE_URL y VITE_SUPABASE_KEY (o pon VITE_SIMULADO=1 para compilar el simulado).');
  }
  // Igual que usingMock en src/api/index.ts
  // Las pruebas de pantallas (npm test) siempre van contra el simulado
  const useMock = !!process.env.VITEST || env.VITE_SIMULADO === '1' || !env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_KEY;
  const apiFile = fileURLToPath(new URL(`./src/api/impl-${useMock ? 'mock' : 'supabase'}.ts`, import.meta.url));

  // Dirección pública de la web: las vistas previas de WhatsApp necesitan enlaces completos
  const siteUrl = (env.VITE_SITE_URL || 'https://chavos-82x.pages.dev').replace(/\/$/, '');

  return {
    resolve: {
      // El servidor elegido sustituye a impl-supabase.ts; el otro no entra en la compilación
      alias: [{ find: /^\.\/impl-supabase$/, replacement: apiFile }],
    },
    define: {
      __BUILD_ID__: JSON.stringify(BUILD_ID),
    },
    plugins: [
      {
        name: 'chavales-site-url',
        transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', siteUrl),
      },
      {
        name: 'chavales-version',
        apply: 'build',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify({ version: BUILD_ID }),
          });
        },
      },
    ],
    test: {
      // Pruebas de pantallas: la app entera en un navegador simulado, contra el servidor simulado
      environment: 'happy-dom',
      environmentOptions: { happyDOM: { url: 'http://localhost:3000/?rapido' } },
      include: ['tests/**/*.test.ts'],
    },
    server: {
      // En esta carpeta de Windows los avisos de cambios no llegan: miramos los archivos cada poco
      watch: { usePolling: true, interval: 300 },
    },
  };
});
