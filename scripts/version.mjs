// The deployed commit: the short hash, plus "-dirty" if the tree has uncommitted changes.
// Printed at the end of `npm run deploy` so the Actions log says what went out.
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
