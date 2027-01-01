import http from 'node:http';
import { env, assertRuntimeConfig } from './config/env.js';
import { connectDb } from './config/db.js';
import { createApp } from './app.js';
import { setupSockets } from './sockets/index.js';

async function main() {
  assertRuntimeConfig();
  await connectDb(env.mongoUri);
  const app = createApp();
  const server = http.createServer(app);
  setupSockets(server);
  server.listen(env.port, () => {
    console.log(`[api] RESTROFLOW API listening on http://localhost:${env.port}`);
  });
}

main().catch((err) => {
  console.error('[api] failed to start:', err.message);
  process.exit(1);
});
