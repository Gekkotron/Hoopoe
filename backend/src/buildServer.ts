import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyLoggerOptions } from 'fastify';
import compress from '@fastify/compress';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { registerStaticSpa } from './staticSpa.js';
import { ZodError } from 'zod';
import { env } from './env.js';
import { pool, dbDriver } from './db/client.js';
import { markDirty } from './db/snapshotScheduler.js';
import { HttpError, pgError } from './lib/http.js';
import { authPlugin } from './http/plugins/auth.js';
import { isLoopbackHost } from './http/loopbackHost.js';
import { LAUNCH_TOKEN_ENV, decideLaunchRequest } from './http/launchToken.js';
import { onboardingRoutes } from './http/routes/onboarding.js';
import { authRoutes } from './http/routes/auth.js';
import { totpRoutes } from './http/routes/auth/totp.js';
import { mcpRpcRoutes } from './http/routes/mcp/index.js';
import { accountsRoutes } from './http/routes/accounts/index.js';
import { patternRoutes } from './http/routes/account-patterns.js';
import { importsRoutes } from './http/routes/imports.js';
import { importsPreviewRoutes } from './http/routes/imports-preview.js';
import { importsDeleteRoutes } from './http/routes/imports-delete.js';
import { importsPdfRoutes } from './http/routes/imports-pdf.js';
import { categoriesRoutes } from './http/routes/categories.js';
import { startDraftSweeper } from './domain/imports/pdf/draft-sweeper.js';
import { startWatchFolder } from './domain/imports/watch-folder.js';
import { startBankSyncScheduler } from './domain/imports/bank-sync.js';
import { startBackupScheduler } from './domain/backup/scheduler.js';
import { startMdnsResponder } from './services/mdns-responder.js';
import { rulesRoutes } from './http/routes/rules.js';
import { transactionsRoutes } from './http/routes/transactions/index.js';
import { reportsRoutes } from './http/routes/reports/index.js';
import { triRoutes } from './http/routes/tri.js';
import { backupRoutes } from './http/routes/backup/index.js';
import { pdfTemplatesRoutes } from './http/routes/pdf-templates.js';
import { balanceCheckpointsRoutes } from './http/routes/balance-checkpoints.js';
import { settingsRoutes } from './http/routes/settings.js';
import { notificationsRoutes } from './http/routes/notifications/index.js';
import { notificationsStreamRoutes } from './http/routes/notifications/stream.js';
import { tipsRoutes } from './http/routes/tips/index.js';
import { runOrphanCleanup } from './http/routes/tips/cleanup.js';
import { mcpSettingsRoutes } from './http/routes/mcp-settings.js';
import { budgetsRoutes } from './http/routes/budgets.js';
import { envelopesRoutes } from './http/routes/envelopes/index.js';
import { reconcileRoutes } from './http/routes/reconcile.js';
import { recurringRoutes } from './http/routes/recurring.js';
import { securityRoutes } from './http/routes/security.js';
import { bankSyncRoutes } from './http/routes/bank-sync/index.js';
import { attachmentsRoutes } from './http/routes/attachments.js';
import { savingsGoalsRoutes } from './http/routes/goals/index.js';
import { loansRoutes } from './http/routes/loans/index.js';
import { fxRatesRoutes } from './http/routes/fx-rates.js';
import { metricsPlugin } from './http/plugins/metrics.js';

// `logger` also takes Fastify logger options (tests pass a capture stream).
export async function build(opts?: { logger?: boolean | FastifyLoggerOptions }): Promise<FastifyInstance> {
  const logger = typeof opts?.logger === 'object'
    ? opts.logger
    : opts?.logger === false
      ? false
      : (env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : true);
  // trustProxy decides what `req.ip` is, and so which bucket each rate limit
  // uses. Behind the Docker nginx it must trust that hop, or every browser
  // shares the nginx container's address (see env.ts TRUST_PROXY).
  const app = Fastify({ logger, trustProxy: env.TRUST_PROXY });

  // Global error handler: bare `throw`s from route handlers land here instead
  // of defaulting to a generic 500. Fastify's built-in validation errors and
  // rate-limit responses still go through their own path — we only reshape
  // the three unhandled categories that used to leak as "Internal Server Error".
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message, ...(err.extra ?? {}) });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'invalid input', issues: err.issues });
    }
    const pgCode = pgError(err)?.code;
    if (pgCode === '23505') return reply.code(409).send({ error: 'conflict' });
    if (pgCode === '23503') return reply.code(400).send({ error: 'foreign key violation' });
    // Anything else with a validation payload / statusCode already set by
    // Fastify (validation, rate limit, 404 through setNotFoundHandler) — fall
    // through to Fastify's default rendering, which honors reply.statusCode.
    reply.send(err);
  });

  // Docker's HEALTHCHECK probes this every 10 s: keep its per-request
  // access logs out of `docker compose logs` (errors still log at warn+).
  app.get('/health', { logLevel: 'warn' }, async () => {
    await pool.query('SELECT 1');
    return {
      ok: true,
      ts: new Date().toISOString(),
      driver: dbDriver,
      locked: false,
      // Desktop builds stamp the app version (entry/tauri.ts reads it from
      // the sidecar bundle's package.json) so release smoke tests can assert
      // the running artifact matches the tag. Absent on the LAN server.
      ...(process.env.HOOPOE_APP_VERSION ? { version: process.env.HOOPOE_APP_VERSION } : {}),
    };
  });

  // Security headers. The Docker path also has an nginx layer that stamps
  // CSP + X-Frame-Options; the desktop path (Tauri sidecar) has no proxy in
  // front, so helmet here is what guards it. Kept minimal on purpose:
  // - CSP off — nginx handles it for Docker; the Tauri WebView loads from
  //   localhost with its own document policy.
  // - HSTS off — the app is LAN-only and mostly served over http://.
  // - COOP/COEP/CORP off — would break tesseract.js and pdfjs workers.
  // What we do want: X-Frame-Options: DENY, X-Content-Type-Options: nosniff,
  // Referrer-Policy: no-referrer — matching the nginx layer for parity.
  await app.register(helmet, {
    contentSecurityPolicy: false,
    strictTransportSecurity: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
  });

  // Response compression. Registered EARLY so every route + @fastify/static
  // reply flows through it. Brotli preferred over gzip when the client
  // supports both (Accept-Encoding negotiation). Threshold 1024 bytes —
  // the CPU cost of compressing a sub-1KB payload is worse than the
  // wire savings.
  //
  // Docker path: nginx.conf's `gzip on` compresses static files it serves
  // directly, and Nginx never touches Content-Encoding on proxied /api/*
  // responses (default gzip_proxied=off), so pre-compressed backend
  // replies pass through unchanged — no double-compression.
  await app.register(compress, {
    encodings: ['br', 'gzip'],
    threshold: 1024,
  });

  await app.register(multipart);
  // Rate limiting. Global default is permissive (300 req/min) — the actual
  // protection is the per-route config on /api/auth/login and
  // /api/onboarding/create, which are stricter. Keyed on `req.ip`, which
  // honors TRUST_PROXY.
  await app.register(rateLimit, {
    global: false,
    max: 300,
    timeWindow: '1 minute',
  });

  // Debounced encrypted snapshots: any successful non-GET/HEAD/OPTIONS
  // request marks the in-memory PGlite dirty so the scheduler flushes an
  // encrypted snapshot to disk shortly after. No-ops when encryption at
  // rest hasn't been activated (see snapshotScheduler.ts).
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    if (reply.statusCode >= 400) return;
    markDirty();
  });

  // none mode answers every request as the local user, so only loopback Host
  // names are served (blocks DNS rebinding). Session mode is untouched.
  if (env.AUTH_MODE === 'none') {
    app.addHook('onRequest', async (req, reply) => {
      if (!isLoopbackHost(req.headers.host)) {
        return reply.code(403).send({ error: 'forbidden host' });
      }
    });
  }

  // Desktop sidecar only: the shell passes a per-launch token and every
  // request must carry the cookie it earns at /__launch (see launchToken.ts).
  // Registered before any route/static plugin; unset (LAN server) = no hook.
  const launchToken = process.env[LAUNCH_TOKEN_ENV];
  if (launchToken) {
    app.addHook('onRequest', async (req, reply) => {
      const decision = decideLaunchRequest(req.method, req.url, req.headers.cookie, launchToken);
      if (decision.action === 'allow') return;
      if (decision.action === 'redirect') {
        return reply
          .header('Set-Cookie', decision.setCookie)
          .header('Cache-Control', 'no-store')
          .redirect(decision.location, 302);
      }
      return reply.code(403).send({ error: 'forbidden' });
    });
  }

  await app.register(metricsPlugin);
  await app.register(authPlugin);

  // Public routes (no auth required to discover / complete onboarding, or log in).
  await app.register(onboardingRoutes);
  await app.register(authRoutes);
await app.register(totpRoutes);
  // /api/mcp/rpc performs its own crypto-based auth (see mcp/index.ts), so it
  // belongs with the public routes rather than the requireAuth-gated block.
  await app.register(mcpRpcRoutes);

  // Authenticated routes (preHandler enforced inside each plugin via addHook).
  await app.register(accountsRoutes);
  await app.register(patternRoutes);
  await app.register(importsRoutes);
  await app.register(importsPreviewRoutes);
  await app.register(importsDeleteRoutes);
  await app.register(importsPdfRoutes);
  await app.register(categoriesRoutes);
  await app.register(rulesRoutes);
  await app.register(transactionsRoutes);
  await app.register(reportsRoutes);
  await app.register(triRoutes);
  await app.register(backupRoutes);
  await app.register(pdfTemplatesRoutes);
  await app.register(balanceCheckpointsRoutes);
  await app.register(settingsRoutes);
  await app.register(notificationsRoutes);
  await app.register(notificationsStreamRoutes);
  await app.register(tipsRoutes);
  await app.register(mcpSettingsRoutes);
  await app.register(budgetsRoutes);
  await app.register(envelopesRoutes);
  await app.register(reconcileRoutes);
  await app.register(recurringRoutes);
  await app.register(securityRoutes);
  await app.register(bankSyncRoutes);
  await app.register(attachmentsRoutes);
  await app.register(savingsGoalsRoutes);
  await app.register(loansRoutes);
  await app.register(fxRatesRoutes);

  const serveStatic = env.SERVE_STATIC ?? env.NODE_ENV === 'production';
  if (serveStatic) {
    const root = env.STATIC_ROOT
      ? path.resolve(env.STATIC_ROOT)
      : path.resolve(process.cwd(), '..', 'frontend/dist');
    await registerStaticSpa(app, root);
  }

  startDraftSweeper(app);
  startWatchFolder(app);
  startBankSyncScheduler(app);
  startBackupScheduler(app);

  // mDNS/Bonjour responder for `<HOOPOE_MDNS_HOSTNAME>.local`. Opt-out via
  // HOOPOE_MDNS=0. Skipped under the test suite — every integration test
  // calls build(), and racing a UDP 5353 bind across hundreds of file
  // modules would spam EADDRINUSE warnings and could stall CI runners.
  if (env.HOOPOE_MDNS && env.NODE_ENV !== 'test') {
    void startMdnsResponder({ hostname: env.HOOPOE_MDNS_HOSTNAME, logger: app.log })
      .then((handle) => {
        app.addHook('onClose', async () => {
          await handle.stop();
        });
      });
  }

  // v2 orphan-key sweep: strip pre-v2 tip ids ('welcome_tour', 'section:*')
  // from every user's dismissed_tips jsonb. One-shot at boot. Failures are
  // logged and swallowed — the app still functions with a stale blob (the
  // client ignores unknown keys), so a transient DB hiccup shouldn't block
  // start-up. Skipped under the test suite: every integration test calls
  // build(...), and a fire-and-forget sweep racing test teardown could
  // touch fixture rows out of band.
  if (env.NODE_ENV !== 'test') {
    runOrphanCleanup().then(
      (stats) => app.log.info({ ...stats }, 'tips: orphan-key sweep complete'),
      (err) => app.log.warn({ err }, 'tips: orphan-key sweep failed'),
    );
  }

  return app;
}
