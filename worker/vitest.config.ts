import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            ROOT_DOMAIN: "localhost:8787",
            ORIGIN_PASSTHROUGH: "app",
            ACCOUNT_QUOTA_BYTES: "20000",
            ADMIN_EMAIL: "admin@example.com",
            ADMIN_LOGINS: "owner@example.com",
            GOOGLE_MOCK: "1",
            GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
            GOOGLE_CLIENT_SECRET: "test-client-secret",
            SESSION_SECRET: "test-only-secret-not-used-anywhere-else-0123456789",
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"], testTimeout: 20000 },
  };
});
