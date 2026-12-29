import compression from 'compression';
import express from 'express';
import { ensureDatabaseInitialized } from './db.ts';
import { createApiRouter } from './routes.ts';

export function createApiApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Compress API JSON and static assets while keeping SSE streaming unbuffered
  app.use(
    compression({
      threshold: 1024,
      filter(req, res) {
        if (req.path === '/api/events' || req.originalUrl?.startsWith('/api/events')) {
          return false;
        }
        const contentType = String(res.getHeader('Content-Type') || '');
        if (contentType.includes('text/event-stream')) {
          return false;
        }
        return compression.filter(req, res);
      },
    })
  );

  // Safe HTTP security headers (preserve iframe compatibility for embedded previews)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // Ensure database schema & seed are initialized on serverless cold starts
  app.use('/api', async (_req, res, next) => {
    try {
      await ensureDatabaseInitialized();
      next();
    } catch (err: any) {
      console.error('Database initialization failed:', err);
      if (!res.headersSent) {
        res.status(503).json({
          error: 'Koneksi basis data gagal diinisialisasi. Periksa konfigurasi database Anda.',
          code: 'DB_INIT_FAILED',
        });
      }
    }
  });

  app.use('/api', createApiRouter());
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  return app;
}

export function attachErrorHandler(app: express.Express) {
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Format data permintaan JSON tidak valid.' });
      return;
    }
    console.error('Unhandled server error:', err);
    if (!res.headersSent) {
      res.status(err?.status || 500).json({ error: 'Terjadi kesalahan internal server. Silakan coba lagi.' });
    }
  });
}
