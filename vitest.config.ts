import { defineConfig } from "vitest/config";

// Separate from vite.config.ts: the React Router plugin is not needed (or wanted) for unit tests.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    // One SQLite file shared by all tests: run files one after another.
    fileParallelism: false,
    env: {
      DATABASE_URL: "file:./test.sqlite",
      APP_ENCRYPTION_KEY: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
      SHOPIFY_APP_URL: "https://mulla-app.example.com",
    },
  },
});
