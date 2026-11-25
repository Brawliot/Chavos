import { describe, expect, it } from 'vitest';
import { gameDaysToTicks } from './index';

describe('gameDaysToTicks', () => {
  it('convierte días de juego en ticks de 1 hora', () => {
    expect(gameDaysToTicks(1)).toBe(24);
    expect(gameDaysToTicks(12)).toBe(288);
  });
});
