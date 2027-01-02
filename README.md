# Cloudflare SaaS Starter Lite

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg)](./tsconfig.json)
[![Runtime: Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020.svg)](https://developers.cloudflare.com/workers/)
[![Node >= 20](https://img.shields.io/badge/CLI-Node%20%3E%3D20%20Zero--Dep-339933.svg)](./bin/seo-geo-check.mjs)

**Cloudflare SaaS Starter Lite** is a minimal, MIT-licensed Cloudflare Workers + Hono + D1 SaaS boilerplate built for solo founders, US/EU indie hackers, and coding agents. Out of the box, it ships multi-tenant isolation, zero-dependency Web Crypto **Stripe + Paddle** HMAC webhooks, per-tenant AI cost guardrails, and a standalone **15-point 2026 SEO & GEO audit CLI** — maintained by [AISaaS Kit](https://aisaaskit.app).

---

## Already running Next.js, Vercel, or another stack?

**No migration required.** Even if your SaaS runs on Next.js, Vercel, Remix, Supabase, or any custom stack, you can use **AISaaS Kit** as a stack-agnostic operating kit without rewriting a single route:

- **10-Second Free SEO & GEO Audit (Zero Install)**:
  ```bash
  npx aisaaskit project qa seo --url https://your-site.com
  ```
  Or audit any live URL instantly in your browser at **[aisaaskit.app/audit](https://aisaaskit.app/audit)**.
- **Adopt Your Existing Repo**: Run `npx aisaaskit project adopt` in any existing codebase to connect optional **[AISaaS Console Cloud](https://console.aisaaskit.app)** for **4-Layer AI Unit Economics** (cost-per-tenant, gross margin, credit burn, and funnel ROI) and scheduled **4-Engine GEO Patrol** (ChatGPT, Perplexity, Claude, and Google AI Overviews).

---

## 1. Why This Starter Exists

Most SaaS boilerplates bundle heavy Node frameworks, ORM layers, and dozens of third-party SDKs that break on edge runtimes and burn context tokens when coding agents inspect the codebase.

`cloudflare-saas-starter-lite` keeps the entire Worker runtime to **one production dependency (`hono`)** and **zero dependencies for the `seo-geo-check` CLI**, so humans and coding agents can audit every line in minutes, verify Stripe + Paddle billing webhooks and 15-point GEO parity locally in under 2 seconds, and deploy straight to Cloudflare Workers + D1.

---

## 2. Comparison: Starter Lite vs. Full AISaaS Kit vs. Traditional Boilerplates

| Dimension | `cloudflare-saas-starter-lite` (This Repo, MIT) | Full [AISaaS Kit](https://aisaaskit.app) (`@aisaaskit/cli` + `@aisaaskit/kit`) | Traditional Next.js + Vercel + Supabase Boilerplate |
| --- | --- | --- | --- |
| **License & Entry** | **MIT Open Source** (Free, single dependency) | `npm create aisaaskit@latest` ([Quickstart Docs](https://aisaaskit.app/docs)) + optional [Cloud Plans](https://aisaaskit.app/pricing) | Paid template ($199–$399) + stacked SaaS subscriptions |
| **Edge Runtime & SSR** | Cloudflare Workers + Hono + D1 SQLite | Edge React 19 + Hono SSR across Workers, D1, KV, R2 & Queues ([Kit SDK](https://aisaaskit.app/docs/kit) · [Live Apps](https://aisaaskit.app/apps)) | Node/Serverless functions + Postgres (higher cold starts) |
| **Billing & Credits FinOps** | Zero-dep Web Crypto **Stripe + Paddle** HMAC-SHA256 + D1 idempotency | `/commerce` (Stripe, Paddle, Polar.sh & Creem) + **`/credits` Hybrid Credits FinOps** ([Kit Docs](https://aisaaskit.app/docs/kit)) | Heavy SDKs; usually Stripe-only without idempotency or AI credit ledgers |
| **Lifecycle Email** | Bring your own webhook handler | **`/email` Lifecycle Email Drip** (onboarding, credit low-balance alerts, churn rescue) | Manual Resend/SendGrid glue code |
| **AI Cost Guardrails** | Per-request `maxCostUsd` + per-tenant UTC daily budget circuit breaker | [Protocol v2 Agents & Sandboxes](https://aisaaskit.app/docs/agent), canary evals & [4-layer unit economics](https://aisaaskit.app/docs/growth) | Typically omitted; uncapped API keys risk runaway bills |
| **2026 GEO & SEO Engine** | Standalone zero-dep **`seo-geo-check` CLI** (15 checks: `FAQPage` parity, `max-image-preview:large`, raster `og:image`, AI crawlers, `/llms.txt`) | `npx aisaaskit project qa seo --url` ([CLI Reference](https://aisaaskit.app/docs/cli)), `@aisaaskit/kit/seo` SSR helpers, [Live Web Audit](https://aisaaskit.app/audit), GSC & IndexNow loops | Manual meta tags; rarely checks AI crawlers, `FAQPage` parity, or `/llms.txt` |
| **Autonomous QA & Monitoring** | Deterministic local Vitest suite + `/e` QA traffic isolation | **Scheduled Rubric v5 GEO/SEO Patrols & 4-Engine AI Visibility Tracking** ([Growth Docs](https://aisaaskit.app/docs/growth)), local Playwright CLI walkthroughs & [14 Agent Skills](https://aisaaskit.app/docs/workflows) | Manual browser checks + external GA4/PostHog scripts |

---

## 3. 30-Second Quick Start

### Clone, Test & Run Locally

```bash
git clone https://github.com/aisaaskit/cloudflare-saas-starter-lite.git
cd cloudflare-saas-starter-lite
npm install
npm run typecheck && npm test
```

Configure local secrets (`STRIPE_WEBHOOK_SECRET` and/or `PADDLE_WEBHOOK_SECRET`) and D1, then start Wrangler:

```bash
cp .dev.vars.example .dev.vars
cp wrangler.example.jsonc wrangler.jsonc
npm run db:migrate:local
npm run dev
```

### Run the Zero-Dependency 15-Point `seo-geo-check` CLI

Audit any live URL or local static HTML build directly with Node 20+ — **no API keys required**:

```bash
node bin/seo-geo-check.mjs https://aisaaskit.app --format markdown
```

Or run the full AISaaS Kit zero-install CLI / browser audit anywhere:

```bash
npx aisaaskit project qa seo --url https://your-app.com
# Or audit live in the browser: https://aisaaskit.app/audit
```

JSON output + CI gate example (exits with code `1` when score is below `--min-score`):

```bash
node bin/seo-geo-check.mjs ./dist/index.html --format json --min-score 90
```

---

## 4. Architecture & Included Modules

```text
cloudflare-saas-starter-lite/
├── bin/
│   └── seo-geo-check.mjs          # Zero-dependency 15-point 2026 SEO/GEO audit CLI
├── src/
│   ├── index.ts                   # Hono Worker: SSR landing, /robots.txt, /llms.txt, /api/health, /e, Stripe + Paddle webhooks, AI route
│   ├── db/schema.sql              # D1 tables: tenants, telemetry_events, stripe_webhook_events, paddle_webhook_events, ai_usage_ledger
│   ├── middleware/
│   │   ├── security-headers.ts    # Strict HSTS, CSP, X-Frame-Options, Referrer-Policy, X-Request-Id
│   │   └── tenant.ts              # Multi-tenant header/subdomain slug validation + assertTenantRow()
│   ├── billing/
│   │   ├── stripe-webhook.ts      # Web Crypto Stripe-Signature (t/v1) HMAC-SHA256, replay window, constant-time hex check, D1 idempotency
│   │   └── paddle-webhook.ts      # Web Crypto Paddle-Signature (ts/h1) HMAC-SHA256, replay window, constant-time check, D1 idempotency
│   ├── ai/
│   │   └── cost-guardrail.ts      # Per-request maxCostUsd + per-tenant daily budget circuit breaker
│   └── seo/
│       ├── audit-core.mjs         # Portable zero-dep 15-check 2026 SEO/GEO & Edge SSR engine
│       └── audit.ts               # Strict TypeScript wrapper & types
└── test/                          # Vitest unit & integration specs across all modules
```

### Module 1: Cloudflare Workers + Hono + D1 Skeleton (`src/index.ts`, `src/db/schema.sql`)
- **Multi-tenant isolation**: Validates tenant slugs from `X-Tenant-Id` or subdomain (`^[a-z0-9][a-z0-9-]{1,47}$`) and fails closed with `assertTenantRow()`.
- **Security headers**: Sets `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`), strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `X-Request-Id`.
- **First-party telemetry (`/e`)**: Captures lightweight product events to D1 with an automatic `is_qa` flag (`?utm_source=qa` / `internal=1`) so QA runs never pollute production conversion funnels.

### Module 2: Zero-Dep Stripe + Paddle Web Crypto Webhooks (`src/billing/stripe-webhook.ts`, `src/billing/paddle-webhook.ts`)
- Built purely on the standard **Web Crypto API** (`crypto.subtle`) — zero Node `crypto` polyfills and zero Stripe/Paddle npm SDK bloat.
- **Stripe (`POST /api/webhooks/stripe`)**: Parses `Stripe-Signature: t=...,v1=...` (including multi-`v1` secret rollovers), signs `${timestamp}.${rawBody}`, verifies HMAC-SHA256 via constant-time hex comparison, enforces timestamp replay tolerance (`maxAgeSeconds = 300`, `maxFutureSkewSeconds = 60`), and deduplicates via `INSERT OR IGNORE` on `stripe_webhook_events`.
- **Paddle (`POST /api/webhooks/paddle`)**: Parses `Paddle-Signature: ts=...;h1=...` (including multi-`h1` rotation), signs `${timestamp}:${rawBody}`, verifies HMAC-SHA256 in constant time, and deduplicates via `INSERT OR IGNORE` on `paddle_webhook_events`.
- Both stores automatically release in-flight claims if a downstream handler throws a transient error so provider retries succeed cleanly.

### Module 3: AI Cost Guardrail Circuit Breaker (`src/ai/cost-guardrail.ts`)
- **Per-request ceiling (`maxCostUsd`)**: Estimates worst-case token cost before hitting any LLM and immediately rejects runaway prompts with `429 AI_REQUEST_COST_LIMIT_EXCEEDED`.
- **Per-tenant daily budget (`dailyBudgetUsd`)**: Queries UTC daily spend from `ai_usage_ledger` (D1 or in-memory) and circuit-breaks with `429 AI_DAILY_BUDGET_EXCEEDED` plus a `Retry-After` header until UTC midnight.
- **Structured unit-economics logs**: Emits JSON `ai_unit_economics` records (`tenantId`, `model`, `estimatedCostUsd`, `actualCostUsd`, `dailySpentUsd`, `budgetUtilizationPct`, `decision`) on every request.

### Module 4: Standalone `seo-geo-check` 15-Point 2026 Audit CLI (`bin/seo-geo-check.mjs`, `src/seo/audit.ts`)
Audits live URLs or local HTML builds (auto-detecting sibling `robots.txt` and `llms.txt`) across 15 concrete 2026 GEO & Edge SSR parity checks:
1. `<title>` exists and stays within `1..60` characters.
2. `<meta name="description">` stays within `50..160` characters.
3. Absolute HTTPS `<link rel="canonical">`.
4. Exactly one non-empty `<h1>` tag.
5. `Strict-Transport-Security` header (`max-age >= 31536000`) enforced on live `https://` URLs.
6. Valid Schema.org `<script type="application/ld+json">` parsing (`@context` + `@type`).
7. SSR visible word count `>= 150` (catches blank client-only SPA shells and thin pages).
8. RFC 9309 `robots.txt` evaluation confirming `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, and `Google-Extended` are allowed on `/`.
9. `/llms.txt` exists with HTTP 200 Markdown content (catches missing files and HTML SPA 404 fallbacks).
10. `<html lang="...">` plus `og:title` and `og:description` metadata.
11. `max-image-preview:large` directive in `<meta name="robots">` or `X-Robots-Tag` (with zero accidental `noindex`).
12. Non-SVG HTTPS `og:image` social preview URL (rejects `.svg` and `data:image/svg+xml` which social/AI unfurlers drop).
13. `FAQPage` JSON-LD 1:1 parity against visible `<details><summary>` Q&A blocks.
14. Zero SSR template interpolation leaks (`undefined`, `[object Object]`, or unrendered `{{...}}`).
15. Edge SSR GEO citation structure (Answer Capsule, semantic `<table>`, `<dl>`, or `<h2>` + `<ul>`/`<ol>` fact blocks).

---

## 5. When to Upgrade to Full AISaaS Kit

`cloudflare-saas-starter-lite` is ideal for validating a single Worker endpoint, testing webhook signatures, or understanding our edge patterns without framework lock-in.

Upgrade to the full **[AISaaS Kit](https://aisaaskit.app)** when you are ready to ship and grow a revenue-generating AI SaaS product without rebuilding billing ledgers, drip emails, and browser QA from scratch:

- **Hybrid Credits FinOps (`@aisaaskit/kit/credits` + `/commerce`)**: Combine recurring Stripe/Paddle/Polar.sh/Creem subscriptions with one-time credit packs, rollover caps, atomic token holds/settlements, and refund clawbacks — see the [Kit SDK Reference](https://aisaaskit.app/docs/kit) and [15 MIT npm Packages](https://aisaaskit.app/packages).
- **Stateful Agents, Sandboxes & Guardrails (`@aisaaskit/agent`)**: Build multi-tenant Protocol v2 SSE agents with human tool approvals, E2B/Cloudflare Container sandboxes, and per-run USD ceilings — explore [Agents & Sandbox Docs](https://aisaaskit.app/docs/agent) or generate a starter config in the zero-key [Interactive Playground](https://aisaaskit.app/playground).
- **Lifecycle Email Drip & AI Unit Economics (`@aisaaskit/kit/email` + `/tracking`)**: Event-driven onboarding sequences, low-credit top-up nudges, and 4-layer AI unit economics & conversion funnel tracking — read the [Growth & Unit Economics Guide](https://aisaaskit.app/docs/growth).
- **Scheduled GEO/SEO Patrols & 4-Engine AI Visibility Tracking**: Scheduled Rubric v5 audits, Perplexity/Claude/ChatGPT/Google AIO citation sweeps, local AppGraph Playwright walkthroughs ([CLI Reference](https://aisaaskit.app/docs/cli)), and [14 coding-agent workflows](https://aisaaskit.app/docs/workflows) — compare plans at **[aisaaskit.app/pricing](https://aisaaskit.app/pricing)** or browse live production examples in the **[Built with AISaaS Kit Directory](https://aisaaskit.app/apps)**.

### Upgrade in Two Commands

```bash
# 1. Run the full 2026 GEO/SEO audit on your live site (or visit https://aisaaskit.app/audit)
npx aisaaskit project qa seo --url https://your-app.com

# 2. Scaffold a full Edge React 19 + Hono + D1 AI SaaS app
npm create aisaaskit@latest my-app
```

---

## 6. Official Documentation & References

- **AISaaS Kit Platform & Quickstart**: [https://aisaaskit.app](https://aisaaskit.app) · [Quickstart Docs](https://aisaaskit.app/docs)
- **CLI Reference & Local Playwright QA**: [https://aisaaskit.app/docs/cli](https://aisaaskit.app/docs/cli)
- **Kit SDK (D1, Billing, Hybrid Credits & SEO)**: [https://aisaaskit.app/docs/kit](https://aisaaskit.app/docs/kit)
- **Agents, Approval Gates & Sandboxes**: [https://aisaaskit.app/docs/agent](https://aisaaskit.app/docs/agent)
- **Agent Workflows, Growth & Packages**: [Workflows & 14 Skills](https://aisaaskit.app/docs/workflows) · [AI Unit Economics & GEO](https://aisaaskit.app/docs/growth) · [npm Packages](https://aisaaskit.app/packages)
- **Interactive Tools & Live Showcase**: [Free 10s Live GEO Auditor](https://aisaaskit.app/audit) · [Cloudflare Workers AI Playground](https://aisaaskit.app/playground) · [Built with AISaaS Kit Apps](https://aisaaskit.app/apps)
- **AISaaS Kit Pricing & Cloud Plans**: [https://aisaaskit.app/pricing](https://aisaaskit.app/pricing)
- **Cloudflare Workers & D1 Docs**: [developers.cloudflare.com/workers/](https://developers.cloudflare.com/workers/)
- **Stripe Webhook Signature Docs**: [docs.stripe.com/webhooks/signatures](https://docs.stripe.com/webhooks/signatures)
- **Paddle Webhook Verification Docs**: [developer.paddle.com/webhooks/signature-verification](https://developer.paddle.com/webhooks/signature-verification)
- **llms.txt Specification**: [llmstxt.org](https://llmstxt.org/)

## License

[MIT](./LICENSE) © 2026–2027 AISaaS Kit Contributors
