import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDistDir = path.resolve(__dirname, '../../web/dist');
const port = Number(process.env.PORT || 3080);

const { app } = createApp({
  staticDir: existsSync(webDistDir) ? webDistDir : undefined,
});

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Kairos API listening on http://localhost:${info.port}`);
});
