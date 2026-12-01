import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { version } from "./scripts/version.mjs";

export default defineConfig({
  plugins: [preact(), cloudflare()],
  define: { __COMMIT__: JSON.stringify(version()) },
});
