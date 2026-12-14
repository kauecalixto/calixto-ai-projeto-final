import { defineConfig } from "vitest/config";

// Several tests start real shells and real child processes (ConPTY start-up alone can take seconds on a cold machine).
// Their own waitFor() calls carry the real, specific timeouts; this is only the outer safety net.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
