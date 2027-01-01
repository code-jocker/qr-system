import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProxyMiddleware } from 'http-proxy-middleware';

const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, 'dist');
const port = Number(process.env.WEB_PORT || 3000);
const apiTarget = process.env.API_URL || 'http://localhost:4000';

const app = express();
app.disable('x-powered-by');

const proxy = createProxyMiddleware({ target: apiTarget, changeOrigin: true, ws: true });
app.use('/api', proxy);
app.use('/uploads', proxy);
app.use('/socket.io', proxy);

app.use(express.static(distDir, { index: false, maxAge: '1h' }));

app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

app.listen(port, () => {
  console.log(`[web] RESTROFLOW web app listening on http://localhost:${port} (API: ${apiTarget})`);
});
