import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Each module keeps its own tests in src/modules/<name>/tests/.
    include: ["src/modules/**/tests/**/*.test.ts"],
    // Starts one temporary database and one temporary storage for the whole run, and removes them after it.
    globalSetup: ["tests/setup/global-setup.ts"],
    // Starting the app and talking to real services takes longer than the default of 5 seconds on a busy machine.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
