import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { DeckStore } from "./store.js";

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000) || 3000;
  const hostname = process.env.HOST ?? "0.0.0.0";
  const dataDir = path.resolve(process.env.DATA_DIR ?? "./data");
  const defaultSeedCandidate = path.resolve("./seed-data");
  const defaultSeedDir = fs.existsSync(defaultSeedCandidate) ? defaultSeedCandidate : dataDir;
  const seedDir = path.resolve(process.env.SEED_DIR ?? defaultSeedDir);
  const clientDir = path.resolve(process.env.CLIENT_DIR ?? "./dist/client");

  const store = new DeckStore(dataDir, seedDir);
  await store.ensureSeeded();

  const app = createApp({
    dataDir,
    seedDir,
    clientDir,
    store,
  });

  serve(
    {
      fetch: app.fetch,
      port,
      hostname,
    },
    (info) => {
      console.log(`DeckMaster server listening on http://${hostname}:${info.port}`);
    },
  );
}

main().catch((err) => {
  console.error("Failed to start DeckMaster server:", err);
  process.exit(1);
});
