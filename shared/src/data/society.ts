/** Estabilidad y apoyo de la población (0-100) de cada provincia. */
export const SOCIETY = {
  /** Valores al empezar la partida. */
  initialStability: 100,
  initialSupport: 90,
  /** Valores de una provincia recién conquistada. */
  conqueredStability: 20,
  conqueredSupport: 10,
  /** Recuperación por tick hasta 100. */
  stabilityRecoveryPerTick: 0.15,
  supportRecoveryPerTick: 0.1,
  /** Apoyo perdido por tick en todas las provincias si la nación se queda sin comida. */
  foodShortageSupportLossPerTick: 0.5,
  /** Cansancio de guerra: apoyo nacional perdido por cada punto de hp perdido en combate. */
  supportLossPerHpLost: 0.005,
  /** Apoyo nacional ganado por cada combate ganado. */
  supportGainPerVictory: 2,
  /**
   * Producción según la estabilidad: min + (1 − min) · estabilidad / 100.
   * Con 0,5: estabilidad 50 → 75 % de producción; 0 → 50 %; 100 → 100 %.
   */
  minStabilityProductionFactor: 0.5,
} as const;

/** Envío de recursos entre aliados. */
export const AID = {
  /** Ticks hasta que llega un envío. */
  deliveryTicks: 24,
  /** Ventana de lo enviado y recibido que guarda la nación (para los indicadores). */
  historyTicks: 168,
} as const;
