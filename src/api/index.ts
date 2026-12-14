// Punto único de acceso a los datos. Las pantallas solo usan `api`.
// Con claves de Supabase en .env se usa el servidor real; sin ellas (o con VITE_SIMULADO=1), el simulado.

import { mockApi } from './mock';
import { supabaseApi } from './supabase';
import type { Api } from './types';

export const usingMock =
  !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_KEY || import.meta.env.VITE_SIMULADO === '1';

export const api: Api = usingMock ? mockApi : supabaseApi;

export * from './types';
export { ApiError, errorText, errorCode } from './errors';
