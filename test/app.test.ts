import { describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";
import { assertTenantRow } from "../src/middleware/tenant.js";
import { evaluateSeoGeoChecks } from "../src/seo/audit.js";

describe("Hono + D1 SaaS Starter App", () => {
  it("returns 200 on /api/health with strict HSTS & CSP security headers", async () => {
    const app = createApp();
    const res = await app.request("https://example.com/api/health");

    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toContain(
      "max-age=31536000"
    );
    expect(res.headers.get("content-security-policy")).toContain(
      "default-src 'self'"
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-request-id")).toBeTruthy();

    const json = (await res.json()) as {
      ok: boolean;
      service: string;
      checks: { d1: string };
    };
    expect(json.ok).toBe(true);
    expect(json.service).toBe("cloudflare-saas-starter-lite");
    expect(json.checks.d1).toBe("unbound");
  });

  it("enforces multi-tenant isolation on /api/tenant/whoami", async () => {
    const app = createApp();

    // Missing tenant -> 401
    const missing = await app.request("https://example.com/api/tenant/whoami");
    expect(missing.status).toBe(401);

    // Invalid tenant slug -> 400
    const invalid = await app.request("https://example.com/api/tenant/whoami", {
      headers: { "x-tenant-id": "BAD_TENANT;DROP TABLE" },
    });
    expect(invalid.status).toBe(400);

    // Valid header -> 200
    const viaHeader = await app.request("https://example.com/api/tenant/whoami", {
      headers: { "x-tenant-id": "acme-labs" },
    });
    expect(viaHeader.status).toBe(200);
    expect(viaHeader.headers.get("x-tenant-id")).toBe("acme-labs");
    expect(await viaHeader.json()).toMatchObject({ tenantId: "acme-labs" });

    // Valid subdomain -> 200
    const viaSubdomain = await app.request(
      "https://northstar.saas.example.com/api/tenant/whoami"
    );
    expect(viaSubdomain.status).toBe(200);
    expect(await viaSubdomain.json()).toMatchObject({ tenantId: "northstar" });
  });

  it("fails closed in assertTenantRow on cross-tenant data", () => {
    const row = { id: "1", tenant_id: "acme" };
    expect(assertTenantRow(row, "acme")).toEqual(row);
    expect(() => assertTenantRow(row, "other-tenant")).toThrow(
      /Tenant isolation violation/
    );
  });

  it("collects first-party /e telemetry and tags QA traffic cleanly", async () => {
    const app = createApp();

    const prodRes = await app.request("https://example.com/e", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "acme",
      },
      body: JSON.stringify({
        event: "signup_completed",
        path: "/pricing",
        sessionId: "sess_123",
      }),
    });
    expect(prodRes.status).toBe(202);
    expect(await prodRes.json()).toEqual({
      accepted: true,
      tenantId: "acme",
      event: "signup_completed",
      isQa: false,
    });

    const qaRes = await app.request("https://example.com/e?utm_source=qa", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "page_view", path: "/?utm_source=qa" }),
    });
    expect(qaRes.status).toBe(202);
    expect(await qaRes.json()).toMatchObject({ accepted: true, isQa: true });

    const badEvent = await app.request("https://example.com/e", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "!!!" }),
    });
    expect(badEvent.status).toBe(400);
  });

  it("ships a 100/100 SEO & GEO compliant SSR landing page, /robots.txt, and /llms.txt", async () => {
    const app = createApp();
    const [pageRes, robotsRes, llmsRes] = await Promise.all([
      app.request("https://example.com/"),
      app.request("https://example.com/robots.txt"),
      app.request("https://example.com/llms.txt"),
    ]);

    const headers: Record<string, string> = {};
    pageRes.headers.forEach((v, k) => {
      headers[k] = v;
    });

    const report = evaluateSeoGeoChecks({
      target: "https://example.com/",
      mode: "url",
      html: await pageRes.text(),
      headers,
      robots: { status: robotsRes.status, body: await robotsRes.text() },
      llmsTxt: { status: llmsRes.status, body: await llmsRes.text() },
    });

    expect(report.score).toBe(100);
    expect(report.summary).toEqual({
      total: 15,
      applicable: 15,
      passed: 15,
      failed: 0,
      skipped: 0,
    });
  });
});
