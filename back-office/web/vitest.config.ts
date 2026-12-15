// The staff console's unit tests (npm run test:console): jsdom, the console's API and ledger
// answered by src/test/backend.ts, and the coverage CI requires.
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  cacheDir: '../node_modules/.vite',
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/test/**',
        // Mounting the console into index.html's #root, which the tests render themselves.
        'src/main.tsx',
      ],
      reporter: ['text-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 90, branches: 80 },
    },
  },
});
