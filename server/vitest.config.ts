import { defineConfig } from 'vitest/config';

// Los tests usan la base de datos real (TEST_DATABASE_URL) y la vacían entre tests: en serie.
export default defineConfig({
  test: { fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000 },
});
