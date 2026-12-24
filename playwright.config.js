import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  // A cold boot loads three.js, Rapier's wasm, a skinned GLB, and two fonts,
  // then waits for the first frame. That is several seconds even on a warm
  // machine, and the suite runs a dozen of them back to back.
  // Boot now constructs four wings, four exhibits, a character, and a
  // procedural environment map before the first fixed step. Measured in this
  // sandbox (software rasterization, no GPU), a cold boot alone runs into the
  // tens of seconds, and the suite runs seventeen of them back to back. These
  // budgets are sized for that, not padded to hide a hang -- every test still
  // fails fast on a real stall because the driven-tick loops are all capped.
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
