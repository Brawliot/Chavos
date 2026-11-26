/** Sesión guardada en el navegador: token y nombre. localStorage puede fallar (modo privado...). */
const KEY = 'juego.session';

export interface Session {
  token: string;
  name: string;
}

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<Session>;
    return typeof data.token === 'string' && typeof data.name === 'string'
      ? { token: data.token, name: data.name }
      : null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // Sin almacenamiento: la sesión dura lo que la pestaña.
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nada que borrar.
  }
}
