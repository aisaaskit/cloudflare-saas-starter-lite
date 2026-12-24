import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types.js";

export interface SecurityHeadersOptions {
  /** Override Content-Security-Policy header value. */
  csp?: string;
  /** HSTS max-age in seconds (default: 31536000 = 1 year). */
  hstsMaxAgeSeconds?: number;
}

const DEFAULT_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
].join("; ");

/**
 * Applies strict security headers (HSTS, CSP, X-Content-Type-Options,
 * Referrer-Policy, X-Frame-Options, Permissions-Policy) and a per-request ID.
 */
export function securityHeaders(
  options: SecurityHeadersOptions = {}
): MiddlewareHandler<AppEnv> {
  const maxAge = options.hstsMaxAgeSeconds ?? 31_536_000;
  const hstsValue = `max-age=${maxAge}; includeSubDomains; preload`;
  const cspValue = options.csp ?? DEFAULT_CSP;

  return async (c, next) => {
    const requestId = c.req.header("x-request-id") ?? crypto.randomUUID();
    c.set("requestId", requestId);

    await next();

    c.header("Strict-Transport-Security", hstsValue);
    c.header("Content-Security-Policy", cspValue);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    c.header("X-Request-Id", requestId);
  };
}
