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
  return {
    define: {
      __BUILD_ID__: JSON.stringify(BUILD_ID),
    },
    plugins: [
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
    server: {
      // En esta carpeta de Windows los avisos de cambios no llegan: miramos los archivos cada poco
      watch: { usePolling: true, interval: 300 },
    },
  };
});
