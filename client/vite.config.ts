import { defineConfig } from 'vite';

// En desarrollo, /api va al servidor (HTTP y WebSocket): el cliente usa el mismo origen, también
// desde un móvil de la misma red (host: true).
const server = process.env['API_TARGET'] ?? 'http://localhost:3000';

export default defineConfig({
  server: {
    host: true,
    proxy: {
      '/api': {
        target: server,
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
