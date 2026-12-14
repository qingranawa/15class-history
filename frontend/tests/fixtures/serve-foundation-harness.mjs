import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cacheDir = await mkdtemp(join(tmpdir(), "15class-foundation-harness-"));
let server;
async function stop(error) {
  if (error) console.error(error);
  try { await server?.close(); } finally { await rm(cacheDir, { recursive: true, force: true }); }
  process.exit(error ? 1 : 0);
}
process.once("disconnect", () => void stop());
process.once("SIGTERM", () => void stop());

try {
  server = await createServer({
    root, cacheDir, configLoader: "native", server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("未取得试验夹具地址");
  process.send?.({ port: address.port });
} catch (error) {
  await stop(error);
}
