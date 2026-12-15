// Punto único de acceso a los datos. Las pantallas solo usan `api`.
// Con claves de Supabase en .env se usa el servidor real; sin ellas (o con VITE_SIMULADO=1), el simulado.
// Cuál de los dos se decide al compilar (vite.config.ts): la versión publicada no lleva el simulado dentro.

import { impl } from './impl-supabase';
import type { Api } from './types';

export const usingMock =
  !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_KEY || import.meta.env.VITE_SIMULADO === '1';

export const api: Api = impl;

export * from './types';
export { ApiError, errorText, errorCode } from './errors';
