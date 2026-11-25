export const DIPLOMACY = {
  /** Ticks que dura una propuesta sin respuesta. */
  proposalTicks: 24,
  /** Duración del armisticio; al terminar vuelven a la guerra salvo que firmen la paz. */
  armisticeTicks: 72,
  /** Tras terminar un armisticio (o romperlo), ticks sin poder proponer otro a la misma nación. */
  armisticeCooldownTicks: 72,
  initialReputation: 80,
  maxReputation: 100,
  /** Recuperación de reputación por tick, hasta maxReputation. */
  reputationRecoveryPerTick: 0.05,
  /** Reputación que se pierde por cada acción. */
  reputationPenalty: {
    declareWarOnPeace: 15,
    breakAlliance: 20,
    breakArmistice: 15,
    switchSide: 25,
  },
  /** Moral que pierden todos los ejércitos de la nación que cambia de bando. */
  switchSideMoralePenalty: 20,
} as const;
