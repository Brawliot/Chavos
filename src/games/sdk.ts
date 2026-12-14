// Contrato que cumple cada minijuego.
//
// Un juego es una carpeta src/games/<id>/ con dos archivos:
//   meta.ts  -> export default defineMeta({...})   datos (sin DOM): nombre, límites, puntuación
//   game.ts  -> export default defineGame({...})   el juego en sí: se monta en un elemento
// Ver src/games/README.md.

export type ScoreFormat = 'points' | 'time' | 'strokes';

export interface GameMeta {
  /** Igual que el nombre de la carpeta. Minúsculas, números y guiones. */
  id: string;
  name: string;
  /** Icono de Tabler Icons (https://tabler.io/icons), por ejemplo 'ti-bolt' */
  icon: string;
  /** Color de la tarjeta del juego */
  color: string;
  /** Reglas en una o dos frases */
  description: string;
  score: {
    /** 'higher': gana quien hace más (puntos). 'lower': gana quien hace menos (tiempo, golpes). */
    better: 'higher' | 'lower';
    /** Cómo se muestra. 'time' se guarda en milisegundos. */
    format: ScoreFormat;
    /** Límites que comprueba el servidor (contra trampas). Siempre enteros. */
    min: number;
    max: number;
  };
  /** Duración máxima de una partida. Pasado este tiempo, la partida se cierra sola. */
  maxSeconds: number;
  /** false para retirarlo sin borrar su historial */
  active?: boolean;
}

export interface GameContext {
  /** Semilla de la partida: todo el grupo juega el mismo día con la misma */
  seed: number;
  /** Aleatorio repetible a partir de la semilla. Úsalo en vez de Math.random(). */
  random: () => number;
  /** Es el intento de prueba */
  practice: boolean;
  /** Marcador en vivo para la barra superior (opcional) */
  setScore: (score: number) => void;
  /** Termina la partida con su puntuación final. Solo cuenta la primera llamada. */
  finish: (score: number) => void;
}

export interface GameInstance {
  /** Quita todo lo que haya montado: eventos, temporizadores, animaciones */
  destroy(): void;
  /** Se llama si el jugador cambia de app (opcional) */
  pause?(): void;
  resume?(): void;
}

export interface GameModule {
  mount(el: HTMLElement, ctx: GameContext): GameInstance | Promise<GameInstance>;
}

export function defineMeta(meta: GameMeta): GameMeta {
  return meta;
}

export function defineGame(game: GameModule): GameModule {
  return game;
}

// ---------- Utilidades para los juegos ----------

/** Generador aleatorio repetible (mulberry32) */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatScore(meta: Pick<GameMeta, 'score'>, value: number): string {
  switch (meta.score.format) {
    case 'time': {
      const totalCs = Math.round(value / 10);
      const m = Math.floor(totalCs / 6000);
      const s = Math.floor(totalCs / 100) % 60;
      const cs = totalCs % 100;
      if (m === 0 && s < 10) return `${s},${String(cs).padStart(2, '0')} s`;
      return `${m}:${String(s).padStart(2, '0')},${String(cs).padStart(2, '0')}`;
    }
    case 'strokes':
      return `${value} ${value === 1 ? 'golpe' : 'golpes'}`;
    default:
      return `${value} pts`;
  }
}

/** La peor puntuación posible: se usa si la partida se cierra sin resultado */
export function worstScore(meta: Pick<GameMeta, 'score'>): number {
  return meta.score.better === 'higher' ? meta.score.min : meta.score.max;
}

/** a es mejor que b */
export function isBetter(meta: Pick<GameMeta, 'score'>, a: number, b: number): boolean {
  return meta.score.better === 'higher' ? a > b : a < b;
}

const ID_RE = /^[a-z0-9-]{2,30}$/;

/** Errores de una ficha de juego, para avisar pronto al crear uno nuevo */
export function validateMeta(meta: GameMeta, folder: string): string[] {
  const errors: string[] = [];
  if (meta.id !== folder) errors.push(`el id "${meta.id}" debe ser igual que la carpeta "${folder}"`);
  if (!ID_RE.test(meta.id)) errors.push('id: solo minúsculas, números y guiones (2-30)');
  if (!meta.name?.trim()) errors.push('falta name');
  if (!meta.icon?.startsWith('ti-')) errors.push('icon debe ser un icono de Tabler, como "ti-bolt"');
  if (!/^#[0-9a-f]{6}$/i.test(meta.color)) errors.push('color debe ser un hex como "#378add"');
  if (!meta.description?.trim()) errors.push('falta description');
  const s = meta.score;
  if (!s || !['higher', 'lower'].includes(s.better)) errors.push('score.better debe ser "higher" o "lower"');
  if (!s || !['points', 'time', 'strokes'].includes(s.format)) errors.push('score.format no válido');
  if (!s || !Number.isInteger(s.min) || !Number.isInteger(s.max) || s.min < 0 || s.max <= s.min)
    errors.push('score.min y score.max deben ser enteros con 0 <= min < max');
  if (!Number.isInteger(meta.maxSeconds) || meta.maxSeconds < 5) errors.push('maxSeconds: entero >= 5');
  return errors;
}
