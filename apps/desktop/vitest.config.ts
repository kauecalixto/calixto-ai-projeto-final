import { defineConfig } from "vitest/config";

// Each test starts a real Electron app: run them one at a time and give them room.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    include: ["test/**/*.test.ts"],
    // instrumentação opcional (test/instrument.ts): só com CALIXTO_INSTRUMENT=<pasta>; sem ela nada muda
    sequence: process.env["CALIXTO_INSTRUMENT"] ? { hooks: "list" } : {},
    setupFiles: process.env["CALIXTO_INSTRUMENT"] ? ["test/instrument.setup.ts"] : [],
  },
});
