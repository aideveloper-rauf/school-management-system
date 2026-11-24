import type { FastifyServerOptions } from 'fastify';
import type { Writable } from 'node:stream';

/**
 * Logger settings (roadmap O-9). Logs must never hold passwords, tokens, cookies or personal data:
 * - request lines keep method and path only: query strings can carry search text (names) or tokens;
 * - headers are not logged (cookie, authorization and CSRF are also redacted, as a second line of defence);
 * - errors keep type, code and a scrubbed message/stack. Quoted values and e-mail addresses are removed, and
 *   extra error properties are dropped (mysql2 errors carry the full SQL with the values in `sql`).
 */

const QUOTED = /'[^'\n]*'|"[^"\n]*"/g;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g;

export function scrubLogText(text: string): string {
  return text.replace(QUOTED, "'…'").replace(EMAIL, '[email]').replace(LONG_TOKEN, '[token]');
}

export function pathOnly(url: string | undefined): string {
  return (url ?? '').split('?')[0]!;
}

interface LoggableError {
  name?: string;
  code?: unknown;
  statusCode?: unknown;
  message?: string;
  stack?: string;
}

export function serializeError(err: LoggableError): { [key: string]: unknown; type: string; message: string; stack: string } {
  return {
    type: err?.name ?? 'Error',
    code: typeof err?.code === 'string' || typeof err?.code === 'number' ? err.code : undefined,
    statusCode: typeof err?.statusCode === 'number' ? err.statusCode : undefined,
    message: scrubLogText(String(err?.message ?? '')),
    stack: scrubLogText(err?.stack ?? ''),
  };
}

export function loggerOptions(level: string, stream?: Writable): NonNullable<FastifyServerOptions['logger']> {
  return {
    level,
    redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]'],
    serializers: {
      req: (req: { method?: string; url?: string; ip?: string }) => ({ method: req.method, url: pathOnly(req.url), ip: req.ip }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      err: serializeError,
    },
    ...(stream ? { stream } : {}),
  };
}
