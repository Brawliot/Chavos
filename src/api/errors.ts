// Errores del servidor con un código estable y su texto para el usuario.

const MESSAGES: Record<string, string> = {
  offline: 'Sin conexión. Revisa internet e inténtalo otra vez.',
  username_taken: 'Ese nombre ya está cogido. Prueba otro.',
  no_profile: 'Tienes que registrarte primero.',
  group_not_found: 'No hay ningún grupo con ese código.',
  group_full: 'Ese grupo está lleno.',
  not_member: 'Ya no estás en este grupo.',
  game_not_found: 'Ese juego no existe.',
  no_attempts_left: 'Ya no te quedan intentos hoy.',
  practice_used: 'Ya has usado el intento de prueba de hoy.',
  attempt_not_found: 'No se encuentra esa partida.',
  attempt_finished: 'Esa partida ya estaba guardada.',
  attempt_expired: 'La partida ha durado demasiado y no cuenta.',
  day_over: 'El día ha terminado: esta partida ya no cuenta.',
  invalid_points: 'La puntuación no es válida.',
  invalid_message: 'El mensaje está vacío o es demasiado largo.',
  too_many_messages: 'Vas muy rápido. Espera un poco antes de escribir más.',
  message_not_found: 'Ese mensaje ya no existe.',
  invalid_subscription: 'No se han podido activar los avisos.',
  not_admin: 'Solo quien administra el grupo puede hacer eso.',
  cannot_kick_self: 'No puedes echarte a ti mismo. Usa "Salir del grupo".',
  banned: 'Te echaron de este grupo. Solo quien lo administra puede dejarte volver.',
  too_many_requests: 'Demasiados intentos seguidos. Espera un rato y vuelve a probar.',
  too_many_groups: 'Ya estás en 30 grupos, que es el máximo. Sal de alguno para entrar en otro.',
  signup_disabled: 'El registro está cerrado ahora mismo. Inténtalo más tarde.',
  invalid_input: 'Algún dato no es válido. Revísalo.',
  not_authenticated: 'Tu sesión ha caducado. Vuelve a abrir la app.',
};

export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/** Texto para enseñar al usuario a partir de cualquier error */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return MESSAGES[e.code] ?? 'Algo ha fallado. Inténtalo otra vez.';
  if (!navigator.onLine) return MESSAGES.offline;
  return 'Algo ha fallado. Inténtalo otra vez.';
}

export function errorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}
