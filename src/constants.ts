// Constantes de la app

import type { ChangeHour } from './api/types';

/** Todos tienen los mismos intentos por juego y día (también en el SQL: attempts_per_day) */
export const ATTEMPTS_PER_DAY = 3;

// [fondo de la tarjeta, color fuerte]
export const GROUP_COLORS: [string, string][] = [
  ['#3c3489', '#afa9ec'],
  ['#72243e', '#ff5c8a'],
  ['#085041', '#5dcaa5'],
  ['#633806', '#fac775'],
  ['#0c447c', '#85b7eb'],
  ['#27500a', '#c6f432'],
];

// [fondo, texto] de los avatares de jugadores
export const AVATAR_COLORS: [string, string][] = [
  ['#ff5c8a', '#4b1528'],
  ['#c6f432', '#173404'],
  ['#5dcaa5', '#04342c'],
  ['#fac775', '#412402'],
  ['#85b7eb', '#042c53'],
  ['#f0997b', '#4a1b0c'],
  ['#afa9ec', '#26215c'],
];

/** Hora de España a la que cambia el juego del grupo */
export const CHANGE_HOURS: { hour: ChangeHour; label: string; icon: string }[] = [
  { hour: 8, label: 'Mañana', icon: 'ti-sunrise' },
  { hour: 16, label: 'Tarde', icon: 'ti-sun' },
  { hour: 0, label: 'Noche', icon: 'ti-moon' },
];

/** Versión que se enseña en Ajustes */
export const APP_VERSION = '0.2.0';
