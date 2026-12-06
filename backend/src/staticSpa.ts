import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

// Serves the built SPA from `root` when the backend answers both /api/* and
// the frontend itself (desktop sidecar, SERVE_STATIC=1). Docker installs put
// nginx in front instead; keep the cache policy in step with
// frontend/nginx.conf:
// - /assets/ holds Vite's content-hashed bundles: a new build means new file
//   names, so they are cached for a year and never revalidated.
// - everything else (index.html above all) is `no-cache`: kept, but
//   revalidated on every load. index.html names the current bundles, so a
//   stale copy after an upgrade would request chunks that no longer exist.

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';

export async function registerStaticSpa(app: FastifyInstance, root: string): Promise<void> {
  const assetsDir = path.join(root, 'assets') + path.sep;
  await app.register(fastifyStatic, {
    root,
    wildcard: false,
    // The plugin's own header would be `public, max-age=0`; set ours instead.
    cacheControl: false,
    setHeaders(reply, filePath) {
      reply.header('Cache-Control', filePath.startsWith(assetsDir) ? IMMUTABLE : REVALIDATE);
    },
  });
  app.setNotFoundHandler((req, reply) => {
    const url = req.raw.url ?? '';
    if (url.startsWith('/api/')) {
      reply.code(404).send({ error: 'not_found' });
      return;
    }
    // A missing hashed bundle is a real 404. Answering with index.html
    // would hand the browser HTML for a module script, a confusing MIME
    // error instead of the chunk-load error the app recovers from.
    if (url.startsWith('/assets/')) {
      reply.code(404).send({ error: 'not_found' });
      return;
    }
    reply.sendFile('index.html');
  });
}
