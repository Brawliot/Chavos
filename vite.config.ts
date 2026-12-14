import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // En esta carpeta de Windows los avisos de cambios no llegan: miramos los archivos cada poco
    watch: { usePolling: true, interval: 300 },
  },
});
