import { defineConfig } from 'vitest/config';

// The simulation and rules run in plain Node: no DOM, no browser.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
