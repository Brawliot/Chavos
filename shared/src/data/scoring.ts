import type { Aspect, Dimension } from '../types';

/**
 * Indicadores y puntuación. Cada celda de la matriz vale de 0 a 100; ver indicators.ts.
 *
 * "Respecto al inicial" se puntúa como 100 · r / (r + 1), con r = valor / valor inicial: igual que
 * al empezar → 50, el doble → 67, la mitad → 33, nada → 0. Deja margen para crecer y nunca pasa
 * de 100.
 */
export const SCORING = {
  /** Cada cuántos ticks se recalculan los indicadores. */
  intervalTicks: 24,
  ticksPerDay: 24,

  /** Pesos dentro de las celdas que combinan varias cosas. */
  cells: {
    military: { power: 0.7, control: 0.3 },
    territorial: { provinces: 0.5, population: 0.5 },
    territorialSocial: { stability: 0.5, support: 0.5 },
    economic: { balance: 0.4, capacity: 0.6 },
    geopolitical: { allies: 0.5, coalitionWeight: 0.5 },
  },
  /** Aliados con los que la parte "número de aliados" llega a 100. */
  targetAllies: 3,
  /** Recursos (ponderados) enviados + recibidos en la ventana de ayuda que valen 100. */
  aidReference: 500,
  /** Un recurso está "cerca de 0" si no cubre este número de días de gastos. */
  scarcityDays: 1,

  /** Peso de cada dimensión dentro de su aspecto. */
  dimensions: {
    military: { strength: 0.5, social: 0.25, supply: 0.25 },
    territorial: { strength: 0.5, social: 0.3, supply: 0.2 },
    economic: { strength: 0.5, social: 0.25, supply: 0.25 },
    geopolitical: { strength: 0.4, social: 0.4, supply: 0.2 },
  } satisfies Record<Aspect, Record<Dimension, number>>,
  /** Peso de cada aspecto en la puntuación total. */
  aspects: {
    military: 0.3,
    territorial: 0.3,
    economic: 0.2,
    geopolitical: 0.2,
  } satisfies Record<Aspect, number>,
} as const;

/** Fin de partida. */
export const ENDGAME = {
  /** Duración por defecto: 60 días de juego. */
  defaultMaxTick: 24 * 60,
  /** Victoria anticipada: una coalición controla este número de capitales de otras naciones. */
  capitalsToWin: 3,
} as const;
