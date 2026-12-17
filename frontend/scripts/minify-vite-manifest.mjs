import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const defaultManifest = fileURLToPath(
  new URL("../dist/.vite/manifest.json", import.meta.url),
);

export function minifyViteManifest(file = defaultManifest) {
  const resolved = path.resolve(file);
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Vite manifest must contain an object");
  }
  fs.writeFileSync(resolved, JSON.stringify(parsed) + "\n");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  minifyViteManifest();
}
