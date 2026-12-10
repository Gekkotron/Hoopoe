import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { HttpError, pgError } from '../lib/http.js';

// Global error handler: bare `throw`s from route handlers land here.
//
// Only errors we understand get a specific body. Everything else is a 500
// with a fixed body: a DrizzleQueryError's message is "Failed query: <sql>
// params: <values>" and the Postgres error behind it names tables, columns
// and constraints, so the details go to the log, never to the client.
export function errorHandler(err: FastifyError, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof HttpError) {
    return reply.code(err.status).send({ error: err.message, ...(err.extra ?? {}) });
  }
  if (err instanceof ZodError) {
    return reply.code(400).send({ error: 'invalid input', issues: err.issues });
  }
  const pgCode = pgError(err)?.code;
  if (pgCode === '23505') return reply.code(409).send({ error: 'conflict' });
  if (pgCode === '23503') return reply.code(400).send({ error: 'foreign key violation' });
  // Fastify's own client errors (schema validation, body too large, bad
  // JSON, rate limit) carry a 4xx statusCode and a message meant for the
  // caller, as does a throw after the route already set a 4xx on the reply:
  // keep Fastify's default rendering for those.
  const status = typeof err.statusCode === 'number'
    ? err.statusCode
    : reply.statusCode >= 400 ? reply.statusCode : 500;
  if (status >= 400 && status < 500) return reply.send(err);
  req.log.error({ err }, 'unhandled error');
  return reply.code(status >= 500 && status < 600 ? status : 500).send({ error: 'internal server error' });
}
