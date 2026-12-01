// The version id shown in the app: the short commit hash, plus "-dirty" if the tree has
// uncommitted changes. Imported by vite.config.ts; run directly to print it.
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function version() {
  try {
    const hash = execSync("git rev-parse --short HEAD").toString().trim();
    const dirty = execSync("git status --porcelain").toString().trim() !== "";
    return dirty ? `${hash}-dirty` : hash;
  } catch {
    return "unknown";
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Deployed version ${version()}`);
