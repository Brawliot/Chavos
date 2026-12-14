// Usuario de este móvil, cargado al arrancar

import type { Profile } from './api';

let current: Profile | null = null;

export function me(): Profile {
  if (!current) throw new Error('sin sesión');
  return current;
}

export function hasSession(): boolean {
  return current !== null;
}

export function setSession(p: Profile | null): void {
  current = p;
}
