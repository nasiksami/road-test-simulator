import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const browserGlobals = [
  'window', 'document', 'navigator', 'performance', 'requestAnimationFrame',
  'setTimeout', 'setInterval', 'localStorage', 'fetch',
].map((name) => ({ name, message: 'src/sim and src/rules must run in plain Node with no DOM or timers.' }));

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', 'artifacts/', 'test-results/', 'playwright-report/', 'reference/', 'tools/', 'public/', 'assets-src/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Architecture rule 1: the simulation (and the rules it calls) is pure and deterministic.
    files: ['src/sim/**/*.ts', 'src/rules/**/*.ts', 'src/config/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['three', 'three/*'], message: 'No Three.js in the simulation or rules.' },
          { group: ['**/render/*', '**/ui/*', '**/render', '**/ui'], message: 'The simulation must not depend on rendering or UI.' },
        ],
      }],
      'no-restricted-globals': ['error', ...browserGlobals,
        { name: 'Date', message: 'No wall-clock time in the simulation. Use sim time.' }],
      'no-restricted-properties': ['error',
        { object: 'Math', property: 'random', message: 'Use the seeded RNG on the sim state.' }],
    },
  },
  {
    // Build scripts run in Node.
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', fetch: 'readonly', Buffer: 'readonly' } },
  },
  {
    // Architecture rule 4: rendering reads sim state and never steps or scores it.
    files: ['src/render/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['**/sim/step', '**/sim/state', '**/rules/scoring', '**/rules/detectors/*'], message: 'Rendering must not change sim state. Import types only.' , allowTypeImports: true },
        ],
      }],
    },
  },
);
