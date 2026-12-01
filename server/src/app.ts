import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { eventsLimiter, globalLimiter, noStore, originCheck, requireJson } from './middleware/security';
import { MODULES } from './routes';
import { docsRouter } from './openapi';
import { prisma } from './lib/prisma';
import { requireAuth } from './middleware/auth';
import { stream } from './lib/realtime';

export const app = express();

app.set('trust proxy', env.TRUST_PROXY); // correct client IP behind Railway / Render (rate limiting)
app.disable('x-powered-by');

// Versioning: the public address is /api/v1/... A future breaking change gets its own /api/v2.
// /api/... (no version) is the same v1, kept for the mobile apps already written against it.
app.use((req, res, next) => {
  if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) req.url = `/api${req.url.slice('/api/v1'.length)}`;
  res.setHeader('API-Version', '1');
  next();
});

// Security headers (no sniffing, no framing, HSTS in production...)
app.use(helmet());
// credentials: true lets the browser send the httpOnly session cookie.
// Only origins listed in CORS_ORIGINS may call the API with cookies.
app.use(cors({ origin: env.CORS_ORIGINS.split(',').map((o) => o.trim()), credentials: true }));
app.use(globalLimiter);
app.use(originCheck);
app.use(requireJson);
app.use(cookieParser());
// rawBody keeps the exact bytes: a webhook signature is computed on them, not on re-built JSON
app.use(
  express.json({
    limit: '100kb',
    strict: true,
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = buf;
    },
  }),
);
app.use(noStore);
// Never log cookies or bodies: they contain sessions and personal data
if (env.NODE_ENV !== 'test') app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Liveness: the process answers. Used by the host and by Docker.
app.get('/api/health', (_req, res) => {
  res.json({ data: { status: 'ok', time: new Date().toISOString() } });
});
// Readiness: the database answers too. Used by the uptime monitor and by the pipeline after a deployment.
app.get('/api/health/ready', async (_req, res) => {
  try {
    const started = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    res.json({ data: { status: 'ready', databaseMs: Date.now() - started, uptimeSeconds: Math.round(process.uptime()), version: process.env.GIT_SHA ?? process.env.RENDER_GIT_COMMIT ?? process.env.RAILWAY_GIT_COMMIT_SHA ?? 'local' } });
  } catch {
    res.status(503).json({ error: { code: 'DATABASE_DOWN', message: 'The database does not answer' } });
  }
});

app.use('/api/docs', docsRouter);
for (const m of MODULES) app.use(`/api${m.path}`, m.router);
// Instant updates (Server-Sent Events): one open connection per dashboard tab
app.get('/api/events', eventsLimiter, requireAuth, stream);

app.use(notFoundHandler);
app.use(errorHandler);
