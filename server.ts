import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { initializeDatabaseSchema } from './server/db.ts';
import { ensureAdminBootstrapState, seedDatabaseIfEmpty } from './server/seed.ts';
import { createApiRouter } from './server/routes.ts';
import { logAuditEvent } from './server/auth.ts';

const PORT = 3000;

function isAllowedCorsOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) return true;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return parsed.port === String(PORT) || parsed.port === '';
    }
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && appUrl !== 'MY_APP_URL') {
      const allowedHost = new URL(appUrl).host;
      if (parsed.host === allowedHost) return true;
    }
    const extraOrigins = (process.env.NERIS_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return extraOrigins.includes(origin);
  } catch {
    return false;
  }
}

export function createAppMiddlewareStack(app: express.Express): void {
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Request correlation ID & security headers compatible with AI Studio preview iframe and Firebase Google Auth popup
  app.use((req, res, next) => {
    const requestId = (req.headers['x-request-id'] as string)?.slice(0, 64) || crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self' https://apis.google.com https://accounts.google.com https://www.gstatic.com",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com data:",
          "img-src 'self' data: blob: https://*.googleusercontent.com",
          "connect-src 'self' https://*.googleapis.com https://accounts.google.com https://*.firebaseapp.com https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://firestore.googleapis.com",
          "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com",
          "object-src 'none'",
          "base-uri 'self'",
        ].join('; ')
      );
    }
    next();
  });

  // Strict CORS origin validation for API endpoints (deny foreign cross-origin requests, no wildcard '*')
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!isAllowedCorsOrigin(origin, req.get('host'))) {
        res.status(403).json({ error: 'Cross-origin API access denied by NERIS origin policy.' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Request-Id');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    res.on('finish', () => {
      if ((res.statusCode === 403 || res.statusCode === 429) && !req.path.startsWith('/auth/login')) {
        try {
          logAuditEvent({
            userId: 'SECURITY_FILTER',
            userName: 'NERIS API Guard',
            userRole: 'SYSTEM',
            action: res.statusCode === 429 ? 'RATE_LIMIT_TRIGGERED' : 'ACCESS_DENIED',
            relatedRecord: `${req.method} ${req.path}`.slice(0, 120),
            description: `API security control returned HTTP ${res.statusCode} for ${req.method} /api${req.path}.`,
            ipAddress: req.ip,
          });
        } catch {
          // Do not throw inside response finish hook
        }
      }
    });

    next();
  });

  app.use(express.json({ limit: '8mb' }));
  app.use('/api', createApiRouter());
}

async function startServer(): Promise<void> {
  initializeDatabaseSchema();
  seedDatabaseIfEmpty();
  ensureAdminBootstrapState();

  const app = express();
  createAppMiddlewareStack(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Global error handler — never expose internal stack traces or filesystem paths
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    if (status === 400 || (err instanceof SyntaxError && 'body' in err)) {
      res.status(400).json({ error: 'Malformed JSON request payload.' });
      return;
    }
    if (status === 413) {
      res.status(413).json({ error: 'Request payload exceeds the maximum allowed size.' });
      return;
    }
    console.error('Unhandled server error:', err instanceof Error ? err.message : 'Unknown error');
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: 'An unexpected server error occurred. Please try again.',
    });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NERIS v2.0 server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.NERIS_TEST_MODE !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start NERIS server:', err);
    process.exit(1);
  });
}
