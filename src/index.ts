import { Hono } from "hono";
import {
  createAiCostGuardrail,
  estimateCostUsd,
  type AiBudgetStore,
  type UnitEconomicsLogEvent,
} from "./ai/cost-guardrail.js";
import {
  D1PaddleEventStore,
  InMemoryPaddleEventStore,
  processPaddleWebhookIdempotent,
  verifyPaddleWebhook,
  type PaddleEventStore,
  type PaddleWebhookEvent,
} from "./billing/paddle-webhook.js";
import { securityHeaders } from "./middleware/security-headers.js";
import { tenantIsolation } from "./middleware/tenant.js";
import type { AppEnv } from "./types.js";

export interface CreateAppOptions {
  paddleStore?: PaddleEventStore;
  onPaddleEvent?: (event: PaddleWebhookEvent) => Promise<void>;
  aiBudgetStore?: AiBudgetStore;
  aiMaxRequestCostUsd?: number;
  aiDailyBudgetUsd?: number;
  aiLogger?: (event: UnitEconomicsLogEvent) => void;
  now?: () => Date;
}

function renderLandingHtml(origin: string): string {
  const canonical = `${origin.replace(/\/$/, "")}/`;
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Cloudflare SaaS Starter Lite",
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Cloudflare Workers",
    url: canonical,
    license: "https://opensource.org/licenses/MIT",
    description:
      "MIT Cloudflare Workers + Hono + D1 SaaS starter with Paddle HMAC webhooks, AI cost guardrails, and a built-in SEO/GEO audit CLI.",
  });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cloudflare SaaS Starter Lite — Hono, D1 &amp; AI Guardrails</title>
  <meta name="description" content="MIT Cloudflare Workers + Hono + D1 SaaS starter with Paddle HMAC webhooks, AI cost guardrails, multi-tenant isolation, and a zero-dependency SEO/GEO audit CLI." />
  <link rel="canonical" href="${canonical}" />
  <meta property="og:title" content="Cloudflare SaaS Starter Lite" />
  <meta property="og:description" content="Minimal MIT Cloudflare Workers + Hono + D1 boilerplate with Paddle webhooks, AI budget circuit breakers, and built-in SEO/GEO checks." />
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body>
  <main>
    <h1>Cloudflare SaaS Starter Lite</h1>
    <p>
      Cloudflare SaaS Starter Lite is a minimal, MIT-licensed edge SaaS boilerplate built on Cloudflare Workers, Hono, and Cloudflare D1.
      It ships the four production building blocks that AI-powered micro-SaaS products actually need on day one without framework lock-in or bloated abstractions.
    </p>
    <section>
      <h2>What Ships Out of the Box</h2>
      <ul>
        <li><strong>Multi-tenant Hono + D1 runtime:</strong> Strict tenant slug validation, security headers (HSTS and Content-Security-Policy), health probe, and QA-isolated first-party event tracking at <code>/e</code>.</li>
        <li><strong>Paddle HMAC-SHA256 webhook verification:</strong> Pure Web Crypto API signature validation, replay timestamp window checks, and atomic D1 idempotency so billing retries never double-credit subscriptions.</li>
        <li><strong>AI Cost Guardrail middleware:</strong> Enforces per-request maximum spend and per-tenant UTC daily budgets before calling upstream language models, while emitting structured JSON unit-economics logs.</li>
        <li><strong>Zero-dependency SEO and GEO audit CLI:</strong> Runs ten 2026 search and generative-engine checks across live URLs or local HTML builds, verifying title length, meta description, canonical links, HSTS, JSON-LD, SSR word count, AI crawler rules in <code>robots.txt</code>, and <code>/llms.txt</code>.</li>
      </ul>
    </section>
    <section>
      <h2>Built for Coding Agents and Solo Founders</h2>
      <p>
        Every module is small enough for a developer or coding agent to read end to end in minutes, verify locally with Vitest, and deploy straight to the Cloudflare global network with Wrangler.
        When your product grows into a multi-site portfolio with evaluation scorecards and automated growth workflows, explore the full AISaaS Kit ecosystem at <a href="https://aisaaskit.app">aisaaskit.app</a>.
      </p>
    </section>
  </main>
</body>
</html>`;
}

const ROBOTS_TXT = `User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: *
Allow: /
`;

function renderLlmsTxt(origin: string): string {
  const base = origin.replace(/\/$/, "");
  return `# Cloudflare SaaS Starter Lite

> MIT-licensed Cloudflare Workers + Hono + D1 SaaS boilerplate with Paddle HMAC webhooks, AI cost guardrails, and a zero-dependency SEO/GEO audit CLI.

## Core Endpoints
- [Landing Page](${base}/): Server-rendered HTML with Schema.org JSON-LD, strict HSTS/CSP headers, and canonical metadata.
- [Health Check](${base}/api/health): JSON readiness probe reporting service status and D1 connectivity.
- [First-Party Telemetry](${base}/e): Lightweight event collector with explicit QA traffic isolation.
- [Paddle Webhook](${base}/api/webhooks/paddle): Web Crypto HMAC-SHA256 signature verification and idempotent event storage.
- [AI Completion Example](${base}/api/ai/complete): Protected by per-request and per-tenant daily AI spend guardrails.

## Full Platform
- [AISaaS Kit](https://aisaaskit.app): Full coding-agent-first SDK, CLI, and multi-site operations stack.
`;
}

function isQaTraffic(body: Record<string, unknown>, reqUrl: string): boolean {
  if (body.isQa === true || body.internal === true) return true;
  const path = typeof body.path === "string" ? body.path : "";
  const combined = `${reqUrl} ${path}`;
  return /(?:utm_source=qa|internal=1|qa=1)/i.test(combined);
}

export function createApp(options: CreateAppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const defaultPaddleStore = new InMemoryPaddleEventStore();

  // Global security headers (HSTS, CSP, X-Frame-Options, etc.)
  app.use("*", securityHeaders());

  // Public SSR landing page + GEO-ready machine files
  app.get("/", (c) => {
    const origin = c.env?.APP_ORIGIN ?? "https://example.com";
    return c.html(renderLandingHtml(origin));
  });

  app.get("/robots.txt", (c) => {
    return c.text(ROBOTS_TXT, 200, {
      "Content-Type": "text/plain; charset=utf-8",
    });
  });

  app.get("/llms.txt", (c) => {
    const origin = c.env?.APP_ORIGIN ?? "https://example.com";
    return c.text(renderLlmsTxt(origin), 200, {
      "Content-Type": "text/markdown; charset=utf-8",
    });
  });

  // Health check
  app.get("/api/health", async (c) => {
    let d1Status: "ok" | "unbound" | "error" = "unbound";
    if (c.env?.DB) {
      try {
        await c.env.DB.prepare("SELECT 1 AS ok").first();
        d1Status = "ok";
      } catch {
        d1Status = "error";
      }
    }

    return c.json(
      {
        ok: d1Status !== "error",
        service: "cloudflare-saas-starter-lite",
        environment: c.env?.ENVIRONMENT ?? "development",
        timestamp: (options.now ? options.now() : new Date()).toISOString(),
        checks: { d1: d1Status },
      },
      d1Status === "error" ? 503 : 200
    );
  });

  // First-party event tracking (/e) with tenant binding + QA isolation
  app.post(
    "/e",
    tenantIsolation({ required: false, defaultTenantId: "public" }),
    async (c) => {
      let body: Record<string, unknown>;
      try {
        body = (await c.req.json()) as Record<string, unknown>;
      } catch {
        return c.json({ error: "INVALID_JSON" }, 400);
      }

      const eventName =
        typeof body.event === "string" ? body.event.trim() : "";
      if (!/^[a-z][a-z0-9_.-]{1,63}$/i.test(eventName)) {
        return c.json(
          {
            error: "INVALID_EVENT_NAME",
            message: "Event name must be 2-64 alphanumeric/underscore/dot chars.",
          },
          400
        );
      }

      const tenantId = c.get("tenantId") ?? "public";
      const path =
        typeof body.path === "string" && body.path.startsWith("/")
          ? body.path.slice(0, 256)
          : "/";
      const sessionId =
        typeof body.sessionId === "string" ? body.sessionId.slice(0, 128) : null;
      const isQa = isQaTraffic(body, c.req.url);
      const props =
        body.props && typeof body.props === "object" ? body.props : {};

      if (c.env?.DB) {
        await c.env.DB.prepare(
          `INSERT INTO telemetry_events
           (id, tenant_id, event_name, path, session_id, is_qa, props_json)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
        )
          .bind(
            crypto.randomUUID(),
            tenantId,
            eventName,
            path,
            sessionId,
            isQa ? 1 : 0,
            JSON.stringify(props)
          )
          .run();
      }

      return c.json(
        {
          accepted: true,
          tenantId,
          event: eventName,
          isQa,
        },
        202
      );
    }
  );

  // Paddle billing webhook: HMAC-SHA256 verification + idempotent event ledger
  app.post("/api/webhooks/paddle", async (c) => {
    const secret = c.env?.PADDLE_WEBHOOK_SECRET ?? "";
    const rawBody = await c.req.text();
    const signatureHeader = c.req.header("paddle-signature");

    const nowSeconds = options.now
      ? Math.floor(options.now().getTime() / 1000)
      : undefined;

    const verification = await verifyPaddleWebhook({
      rawBody,
      signatureHeader,
      secret,
      nowSeconds,
    });

    if (!verification.valid) {
      return c.json(
        {
          error: "INVALID_PADDLE_SIGNATURE",
          reason: verification.reason,
        },
        401
      );
    }

    let event: PaddleWebhookEvent;
    try {
      event = JSON.parse(rawBody) as PaddleWebhookEvent;
    } catch {
      return c.json({ error: "INVALID_JSON" }, 400);
    }

    if (!event?.event_id || !event?.event_type || !event?.occurred_at) {
      return c.json({ error: "INVALID_PADDLE_EVENT" }, 400);
    }

    const store =
      options.paddleStore ??
      (c.env?.DB ? new D1PaddleEventStore(c.env.DB) : defaultPaddleStore);

    const result = await processPaddleWebhookIdempotent(
      store,
      rawBody,
      event,
      async (evt) => {
        if (options.onPaddleEvent) {
          await options.onPaddleEvent(evt);
        }
      }
    );

    return c.json(result, 200);
  });

  // Tenant-scoped routes
  app.get("/api/tenant/whoami", tenantIsolation({ required: true }), (c) => {
    return c.json({
      tenantId: c.get("tenantId"),
      requestId: c.get("requestId"),
    });
  });

  // AI endpoint protected by tenant isolation + AI Cost Guardrail circuit breaker
  app.post(
    "/api/ai/complete",
    tenantIsolation({ required: true }),
    createAiCostGuardrail({
      maxCostUsd: options.aiMaxRequestCostUsd,
      dailyBudgetUsd: options.aiDailyBudgetUsd,
      store: options.aiBudgetStore,
      logger: options.aiLogger,
      now: options.now,
    }),
    async (c) => {
      const guardrail = c.get("aiGuardrail");
      const body = (await c.req.json().catch(() => ({}))) as {
        prompt?: string;
        model?: string;
        promptTokens?: number;
        completionTokens?: number;
      };

      const prompt = typeof body.prompt === "string" ? body.prompt : "";
      const model = guardrail?.model ?? "@cf/meta/llama-3.1-8b-instruct";
      const promptTokens =
        typeof body.promptTokens === "number"
          ? body.promptTokens
          : Math.max(1, Math.ceil(prompt.length / 4));
      const completionTokens =
        typeof body.completionTokens === "number" ? body.completionTokens : 64;

      const actualCostUsd = estimateCostUsd({
        model,
        promptTokens,
        completionTokens,
      });

      await guardrail?.recordUsage({
        promptTokens,
        completionTokens,
        actualCostUsd,
        status: "ok",
      });

      return c.json({
        ok: true,
        tenantId: c.get("tenantId"),
        model,
        output: `Echo (${model}): ${prompt.slice(0, 120)}`,
        usage: {
          promptTokens,
          completionTokens,
          actualCostUsd,
        },
      });
    }
  );

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
};
