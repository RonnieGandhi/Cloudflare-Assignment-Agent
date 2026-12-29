import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./mocks/wrangler.jsonc" },
      // Pinned so a developer's .dev.vars cannot change what the tests see.
      miniflare: { bindings: { ACCESS_KEY: "", WEBHOOK_SECRET: "local-mock-secret" } }
    })
  ],
  test: { testTimeout: 30000 }
});
