import { defineConfig } from 'vitest/config';

// The simulation and rules run in plain Node: no DOM, no browser.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Every drive now runs the town's traffic (R6 stage (c1)): a scripted drive takes a few seconds.
    testTimeout: 60_000,
  },
});
