/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Dirección del servidor (por defecto /api, que Vite pasa al servidor en desarrollo). */
  readonly VITE_API_URL?: string;
}
