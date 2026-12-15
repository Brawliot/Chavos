import { defineConfig } from 'vite';

// Número de versión de cada compilación. La app lo compara con /version.json para saber si hay una nueva.
const BUILD_ID = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [
    {
      name: 'chavales-version',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: BUILD_ID }) });
      },
    },
  ],
  server: {
    // En esta carpeta de Windows los avisos de cambios no llegan: miramos los archivos cada poco
    watch: { usePolling: true, interval: 300 },
  },
});
