// The global error handler must never put a raw driver/ORM message on the
// wire: a DrizzleQueryError reads "Failed query: <sql> params: <values>",
// and the Postgres error behind it names tables, columns and constraint
// internals. Only the log keeps the details.
import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { z } from 'zod';
import { errorHandler } from '../errorHandler.js';
import { HttpError } from '../../lib/http.js';

function pgLikeError(code: string, message: string) {
  // Shape drizzle-orm >= 0.44 produces: wrapper without `code`, driver error on `.cause`.
  const driver = Object.assign(new Error(message), { code });
  return Object.assign(new Error(`Failed query: insert into "transactions" ("date") values ($1)\nparams: 2026-13-45`), { cause: driver });
}

async function appWith(thrower: () => unknown) {
  const lines: Array<Record<string, unknown>> = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      for (const l of String(chunk).split('\n')) if (l.trim()) lines.push(JSON.parse(l));
      cb();
    },
  });
  const app = Fastify({ logger: { level: 'info', stream } });
  app.setErrorHandler(errorHandler);
  app.get('/boom', async () => { throw thrower(); });
  app.post('/validated', { schema: { body: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } } } }, async () => ({ ok: true }));
  await app.ready();
  return { app, lines };
}

describe('errorHandler', () => {
  it('answers an unknown Postgres error with a generic 500 body and logs the details', async () => {
    const { app, lines } = await appWith(() => pgLikeError('22008', 'date/time field value out of range: "2026-13-45"'));
    try {
      const res = await app.inject({ method: 'GET', url: '/boom' });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal server error' });
      expect(res.body).not.toMatch(/Failed query|transactions|2026-13-45|out of range/);
      const logged = JSON.stringify(lines);
      expect(logged).toContain('Failed query');
      expect(logged).toContain('date/time field value out of range');
    } finally {
      await app.close();
    }
  });

  it('answers a plain thrown Error with the same generic 500 body', async () => {
    const { app } = await appWith(() => new Error('ENOENT: /data/secret/path.json'));
    try {
      const res = await app.inject({ method: 'GET', url: '/boom' });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal server error' });
    } finally {
      await app.close();
    }
  });

  it('keeps an explicit 5xx status but still hides the message', async () => {
    const { app } = await appWith(() => Object.assign(new Error('upstream said: token=abc'), { statusCode: 503 }));
    try {
      const res = await app.inject({ method: 'GET', url: '/boom' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: 'internal server error' });
    } finally {
      await app.close();
    }
  });

  it('maps unique and foreign-key violations to 409 / 400', async () => {
    const dup = await appWith(() => pgLikeError('23505', 'duplicate key value violates unique constraint "x"'));
    const fk = await appWith(() => pgLikeError('23503', 'insert violates foreign key constraint "y"'));
    try {
      expect((await dup.app.inject({ method: 'GET', url: '/boom' })).json()).toEqual({ error: 'conflict' });
      const r = await fk.app.inject({ method: 'GET', url: '/boom' });
      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual({ error: 'foreign key violation' });
    } finally {
      await dup.app.close();
      await fk.app.close();
    }
  });

  it('passes HttpError and ZodError through as before', async () => {
    const http = await appWith(() => new HttpError(404, 'not found', { id: 7 }));
    const zod = await appWith(() => z.object({ a: z.string() }).parse({}));
    try {
      const r1 = await http.app.inject({ method: 'GET', url: '/boom' });
      expect(r1.statusCode).toBe(404);
      expect(r1.json()).toEqual({ error: 'not found', id: 7 });
      const r2 = await zod.app.inject({ method: 'GET', url: '/boom' });
      expect(r2.statusCode).toBe(400);
      expect(r2.json().error).toBe('invalid input');
    } finally {
      await http.app.close();
      await zod.app.close();
    }
  });

  it("leaves Fastify's own 4xx errors (schema validation) untouched", async () => {
    const { app } = await appWith(() => new Error('unused'));
    try {
      const res = await app.inject({ method: 'POST', url: '/validated', payload: {} });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toMatch(/required property 'x'/);
    } finally {
      await app.close();
    }
  });
});
