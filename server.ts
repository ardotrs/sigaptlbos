import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { attachErrorHandler, createApiApp } from './server/app.ts';
import { db, ensureDatabaseInitialized } from './server/db.ts';
import { closeAllSseClients } from './server/realtime.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  await ensureDatabaseInitialized();

  const app = createApiApp();
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidateDist = path.resolve(__dirname, 'dist');
    const distDir = fs.existsSync(candidateDist)
      ? candidateDist
      : path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1d',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexPath)) {
        res.status(503).send('Aplikasi belum dibuild. Jalankan npm run build terlebih dahulu.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexPath);
    });
  }

  attachErrorHandler(app);

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`SIGAP TL-BOS server listening on http://localhost:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down SIGAP TL-BOS gracefully...`);
    closeAllSseClients();
    server.close(async () => {
      try {
        await db.close();
      } catch {
        // Ignore if already closed
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Fatal error starting SIGAP TL-BOS server:', err);
  process.exit(1);
});
