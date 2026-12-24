import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types.js";

const TENANT_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const RESERVED_SUBDOMAINS = new Set(["www", "api", "app", "admin", "localhost"]);

export interface TenantMiddlewareOptions {
  /** Reject requests missing a valid tenant identifier (default: true). */
  required?: boolean;
  /** Header name carrying the tenant slug (default: x-tenant-id). */
  headerName?: string;
  /** Optional fallback tenant slug when not required (default: undefined). */
  defaultTenantId?: string;
  /** Enable subdomain extraction like acme.app.example.com (default: true). */
  allowSubdomain?: boolean;
}

export function isValidTenantId(value: string): boolean {
  return TENANT_SLUG_RE.test(value);
}

/**
 * Extracts a tenant slug from X-Tenant-Id header or host subdomain.
 */
export function resolveTenantFromRequest(
  headers: Headers,
  requestUrl: string,
  options: Pick<TenantMiddlewareOptions, "headerName" | "allowSubdomain"> = {}
): { tenantId: string | null; invalidRaw?: string } {
  const headerName = options.headerName ?? "x-tenant-id";
  const headerVal = headers.get(headerName)?.trim().toLowerCase();

  if (headerVal) {
    if (!isValidTenantId(headerVal)) {
      return { tenantId: null, invalidRaw: headerVal };
    }
    return { tenantId: headerVal };
  }

  if (options.allowSubdomain !== false) {
    try {
      const host = new URL(requestUrl).hostname.toLowerCase();
      const parts = host.split(".");
      if (parts.length >= 3) {
        const candidate = parts[0];
        if (candidate && !RESERVED_SUBDOMAINS.has(candidate)) {
          if (isValidTenantId(candidate)) {
            return { tenantId: candidate };
          }
          return { tenantId: null, invalidRaw: candidate };
        }
      }
    } catch {
      // Ignore malformed URLs; caller handles missing tenant.
    }
  }

  return { tenantId: null };
}

/**
 * Multi-tenant isolation middleware.
 * Validates and binds `c.get("tenantId")` for downstream handlers and D1 queries.
 */
export function tenantIsolation(
  options: TenantMiddlewareOptions = {}
): MiddlewareHandler<AppEnv> {
  const required = options.required ?? true;

  return async (c, next) => {
    const resolved = resolveTenantFromRequest(c.req.raw.headers, c.req.url, {
      headerName: options.headerName,
      allowSubdomain: options.allowSubdomain,
    });

    if (resolved.invalidRaw) {
      return c.json(
        {
          error: "INVALID_TENANT_ID",
          message:
            "Tenant ID must be 2-48 lowercase alphanumeric characters or hyphens.",
        },
        400
      );
    }

    const tenantId = resolved.tenantId ?? options.defaultTenantId ?? null;
    if (!tenantId) {
      if (required) {
        return c.json(
          {
            error: "TENANT_REQUIRED",
            message: `Missing tenant context. Provide ${options.headerName ?? "X-Tenant-Id"} header.`,
          },
          401
        );
      }
      await next();
      return;
    }

    c.set("tenantId", tenantId);
    c.header("X-Tenant-Id", tenantId);
    await next();
  };
}

/**
 * Runtime guard for D1 rows returned from tenant-scoped queries.
 * Throws if a row belongs to a different tenant to fail closed on mis-scoped SQL.
 */
export function assertTenantRow<T extends { tenant_id: string }>(
  row: T | null | undefined,
  expectedTenantId: string
): T | null {
  if (!row) return null;
  if (row.tenant_id !== expectedTenantId) {
    throw new Error(
      `Tenant isolation violation: expected "${expectedTenantId}", got "${row.tenant_id}"`
    );
  }
  return row;
}
