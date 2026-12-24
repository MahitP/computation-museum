import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tests/cores/**/*.test.js',
      'tests/integration/**/*.test.js',
      // Presenter tests: three.js is allowed here, unlike in cores. They exist for
      // claims that live in geometry rather than logic — a rotation sign that
      // leaves a mechanism turning convincingly while meaning nothing is exactly
      // the kind of defect a screenshot passes over.
      'tests/presenters/**/*.test.js',
    ],
    reporters: 'default',
  },
});
