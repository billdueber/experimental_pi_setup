import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    include: [
      "tests/**/*.test.ts",
      "template/agent/extensions/*/__tests__/**/*.test.ts",
    ],
    exclude: ["node_modules", "tests/e2e/**"],
    environment: "node",
    globals: true,
    mockReset: true,
  },
  resolve: {
    alias: {
      // Allow extensions to import from pi pkg in tests without real install
      "@earendil-works/pi-coding-agent": path.resolve(
        __dirname,
        "tests/helpers/pi-stub.ts"
      ),
      // Allow extensions to import sibling logging module
      "../../logging/routing-trace": path.resolve(
        __dirname,
        "template/agent/extensions/logging/routing-trace.ts"
      ),
      "../../utils/routing-logger": path.resolve(
        __dirname,
        "template/agent/extensions/utils/routing-logger.ts"
      ),
      "../utils/routing-logger": path.resolve(
        __dirname,
        "template/agent/extensions/utils/routing-logger.ts"
      ),
      "../routing-logger": path.resolve(
        __dirname,
        "template/agent/extensions/utils/routing-logger.ts"
      ),
    },
  },
});