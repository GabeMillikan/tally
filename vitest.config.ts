import { defineConfig } from "vitest/config";

// Kept separate from vite.config.ts so tests don't spin up the Cloudflare plugin.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], environment: "node" } });
