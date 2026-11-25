import type { ValidationResult } from './types';

export const OK: ValidationResult = { ok: true };

export function fail(reason: string): ValidationResult {
  return { ok: false, reason };
}
