import { existsSync } from 'node:fs';
import type { Server as HttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { attachTerminalWs } from './routes/devices.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDistDir = process.env.WEB_DIST_DIR || path.resolve(__dirname, '../../web/dist');
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3080);

const { app } = createApp({
  staticDir: existsSync(webDistDir) ? webDistDir : undefined,
});

const server = serve({ fetch: app.fetch, hostname: host, port }, (info) => {
  console.log(`Kairos API listening on http://${host}:${info.port}`);
});

attachTerminalWs(server as unknown as HttpServer);
