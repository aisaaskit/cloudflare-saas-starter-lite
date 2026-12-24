# Cloudflare SaaS Starter Lite

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg)](./tsconfig.json)
[![Runtime: Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020.svg)](https://developers.cloudflare.com/workers/)
[![Node >= 20](https://img.shields.io/badge/CLI-Node%20%3E%3D20%20Zero--Dep-339933.svg)](./bin/seo-geo-check.mjs)

**Cloudflare SaaS Starter Lite** is a minimal, MIT-licensed Cloudflare Workers + Hono + D1 SaaS boilerplate built for solo founders and coding agents. Out of the box, it ships multi-tenant isolation, zero-dependency Web Crypto Paddle HMAC webhooks, per-tenant AI cost guardrails, and a standalone 10-point SEO/GEO audit CLI — maintained by [AISaaS Kit](https://aisaaskit.app).

---

## 1. Why This Starter Exists

Most SaaS boilerplates bundle heavy Node frameworks, ORM layers, and dozens of third-party SDKs that break on edge runtimes and burn tokens when coding agents read the codebase.

`cloudflare-saas-starter-lite` keeps the entire runtime to **one production dependency (`hono`)** and **zero dependencies for the `seo-geo-check` CLI**, so both humans and coding agents can audit every line in minutes, run all 19 Vitest checks in under 2 seconds, and deploy straight to Cloudflare Workers + D1.

---

## 2. Comparison: Starter Lite vs. Full AISaaS Kit vs. Traditional Boilerplates

| Dimension | `cloudflare-saas-starter-lite` (This Repo, MIT) | Full [AISaaS Kit](https://aisaaskit.app) (`@aisaaskit/core` + `@aisaaskit/kit`) | Traditional Next.js + Vercel + Supabase Boilerplate |
| --- | --- | --- | --- |
| **License & Cost** | **MIT Open Source** (Free, self-hostable) | Full coding-agent SDK, CLI & multi-site platform | Usually paid template ($199–$399) + managed tiers |
| **Edge Runtime & Database** | Cloudflare Workers + Hono + D1 SQLite | Portable Web-Standard runtime (Workers/D1/KV/R2 + Node) | Node/Serverless functions + Postgres (higher cold start) |
| **Billing & Webhooks** | Native Web Crypto **Paddle HMAC-SHA256** + D1 idempotency | Multi-provider billing, entitlements & webhook pipelines | Heavy SDKs, often Stripe-only without idempotency ledger |
| **AI Cost Guardrails** | Per-request `maxCostUsd` + per-tenant daily budget circuit breaker | Multi-provider routing, canary evals & 4-layer unit economics | Typically omitted; uncapped API keys risk runaway bills |
| **SEO & GEO Readiness** | Standalone zero-dep **`seo-geo-check` CLI** (10 checks: JSON-LD, SSR words, AI crawlers, `/llms.txt`) | Automated edge SSR meta/JSON-LD injection, GSC & IndexNow loop | Manual meta tags; rarely checks AI crawlers or `/llms.txt` |
| **First-Party Analytics** | Lightweight `/e` endpoint with explicit QA traffic isolation | Full `/e` funnel, retention & experiment attribution | External GA4/PostHog scripts (ad-blocker loss + cookie banners) |
| **Coding-Agent Ergonomics** | ~900 LOC total, strict TypeScript, 19 deterministic Vitest specs | Progressive CLI schema discovery, skills & closed-loop QA | Large monorepo boilerplate with high context overhead |

---

## 3. 30-Second Quick Start

### Clone, Test & Run Locally

```bash
git clone https://github.com/aisaaskit/cloudflare-saas-starter-lite.git
cd cloudflare-saas-starter-lite
npm install
npm run typecheck && npm test
```

Configure local secrets and D1, then start Wrangler:

```bash
cp .dev.vars.example .dev.vars
cp wrangler.example.jsonc wrangler.jsonc
npm run db:migrate:local
npm run dev
```

### Run the Zero-Dependency `seo-geo-check` CLI (No Install Required)

You can run the 10-point SEO & GEO audit CLI directly with Node 20+ against any live URL or local static HTML build — **no `npm install` and no API keys required**:

```bash
node bin/seo-geo-check.mjs https://aisaaskit.app --format markdown
```

**Real output:**

```markdown
# SEO & GEO Audit Report

- **Target**: `https://aisaaskit.app/`
- **Score**: **100/100** (10/10 passed, 0 failed, 0 skipped)
- **Audited At**: 2026-12-24T09:23:24.153Z

| Status | Category | Check | Details |
| --- | --- | --- | --- |
| PASS | SEO | Title length (1..60 chars) | 58 chars: "AISaaS Kit — TypeScript AI SaaS Kit for Cloudflare Workers" |
| PASS | SEO | Meta description (50..160 chars) | 148 chars (within 50..160). |
| PASS | SEO | HTTPS Canonical URL | Canonical: https://aisaaskit.app/ |
| PASS | SEO | Single semantic <h1> | 1 <h1> found: "Build AI SaaS at the edge." |
| PASS | SECURITY | HSTS response header (max-age >= 31536000) | HSTS active (max-age=31536000; includeSubDomains; preload). |
| PASS | GEO | Valid Schema.org JSON-LD | 4 valid block(s): Organization, BreadcrumbList, SoftwareApplication, FAQPage |
| PASS | GEO | SSR visible word count (>= 150) | 3850 SSR words rendered in initial HTML. |
| PASS | GEO | robots.txt allows AI search crawlers | All 5 AI crawlers allowed: GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended. |
| PASS | GEO | /llms.txt Markdown index present | /llms.txt present (5663 bytes of Markdown). |
| PASS | SEO | Document lang & Open Graph metadata | lang="en", og:title & og:description present. |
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
│   └── seo-geo-check.mjs          # Zero-dependency 10-point SEO/GEO audit CLI
├── src/
│   ├── index.ts                   # Hono Worker: SSR landing, /robots.txt, /llms.txt, /api/health, /e, webhooks, AI route
│   ├── db/schema.sql              # D1 tables: tenants, telemetry_events, paddle_webhook_events, ai_usage_ledger
│   ├── middleware/
│   │   ├── security-headers.ts    # Strict HSTS, CSP, X-Frame-Options, Referrer-Policy, X-Request-Id
│   │   └── tenant.ts              # Multi-tenant header/subdomain slug validation + assertTenantRow()
│   ├── billing/
│   │   └── paddle-webhook.ts      # Web Crypto HMAC-SHA256 verification, replay window, D1 idempotency
│   ├── ai/
│   │   └── cost-guardrail.ts      # Per-request maxCostUsd + per-tenant daily budget circuit breaker
│   └── seo/
│       ├── audit-core.mjs         # Portable zero-dep SEO/GEO 10-check engine
│       └── audit.ts               # Strict TypeScript wrapper & types
└── test/                          # 19 Vitest unit & integration tests across all 4 modules
```

### Module 1: Cloudflare Workers + Hono + D1 Skeleton (`src/index.ts`, `src/db/schema.sql`)
- **Multi-tenant isolation**: Validates tenant slugs from `X-Tenant-Id` or subdomain (`^[a-z0-9][a-z0-9-]{1,47}$`) and fails closed with `assertTenantRow()`.
- **Security headers**: Sets `Strict-Transport-Security` (`max-age=31536000; includeSubDomains; preload`), strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `X-Request-Id`.
- **First-party telemetry (`/e`)**: Captures lightweight product events to D1 with an automatic `is_qa` flag (`?utm_source=qa` / `internal=1`) so QA runs never pollute production conversion funnels.

### Module 2: Paddle Webhook Idempotent HMAC-SHA256 (`src/billing/paddle-webhook.ts`)
- Built purely on the standard **Web Crypto API** (`crypto.subtle`) — zero Node crypto polyfills required.
- Parses `Paddle-Signature: ts=...;h1=...` including multi-`h1` secret rotation headers, verifies HMAC-SHA256 in constant time, and rejects expired/replayed timestamps (`maxAgeSeconds = 300`, `maxFutureSkewSeconds = 60`).
- Uses atomic `INSERT OR IGNORE` on `paddle_webhook_events` so duplicate webhook retries return `{ status: "duplicate" }` without re-running billing side effects, while releasing the claim if a transient handler error occurs.

### Module 3: AI Cost Guardrail Circuit Breaker (`src/ai/cost-guardrail.ts`)
- **Per-request ceiling (`maxCostUsd`)**: Estimates worst-case token cost before hitting any LLM and immediately rejects runaway prompts with `429 AI_REQUEST_COST_LIMIT_EXCEEDED`.
- **Per-tenant daily budget (`dailyBudgetUsd`)**: Queries UTC daily spend from `ai_usage_ledger` (D1 or in-memory) and circuit-breaks with `429 AI_DAILY_BUDGET_EXCEEDED` plus a `Retry-After` header until UTC midnight.
- **Structured unit-economics logs**: Emits JSON `ai_unit_economics` records (`tenantId`, `model`, `estimatedCostUsd`, `actualCostUsd`, `dailySpentUsd`, `budgetUtilizationPct`, `decision`) on every request.

### Module 4: Standalone `seo-geo-check` 10-Point Audit CLI (`bin/seo-geo-check.mjs`, `src/seo/audit.ts`)
Audits live URLs or local HTML builds (auto-detecting sibling `robots.txt` and `llms.txt`) across 10 concrete 2026 SEO & GEO checks:
1. `<title>` exists and stays within `1..60` characters.
2. `<meta name="description">` stays within `50..160` characters.
3. Absolute HTTPS `<link rel="canonical">`.
4. Exactly one non-empty `<h1>` tag.
5. `Strict-Transport-Security` header with `max-age >= 31536000`.
6. Valid Schema.org `<script type="application/ld+json">` parsing (`@context` + `@type`).
7. SSR visible word count `>= 150` (catches blank client-only SPA shells and thin pages).
8. RFC 9309 `robots.txt` evaluation confirming `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, and `Google-Extended` are allowed on `/`.
9. `/llms.txt` exists with HTTP 200 Markdown content (catches missing files and HTML SPA 404 fallbacks).
10. `<html lang="...">` plus `og:title` and `og:description` metadata.

---

## 5. Coding-Agent & CI Workflow

Add `seo-geo-check` and `vitest` to any CI pipeline or coding-agent verify loop:

```bash
# 1. Static types & unit tests (all 4 modules)
npm run typecheck
npm test

# 2. Gate production deploys on SEO & GEO readiness
node bin/seo-geo-check.mjs https://your-domain.com --min-score 90 --format markdown

# 3. Machine-readable JSON output for agent fix loops
node bin/seo-geo-check.mjs https://your-domain.com --format json
```

---

## 6. Official Documentation & References

- **Cloudflare Workers AI**: [developers.cloudflare.com/workers-ai/](https://developers.cloudflare.com/workers-ai/)
- **Cloudflare AI Gateway Spend Limits**: [developers.cloudflare.com/ai-gateway/features/spend-limits/](https://developers.cloudflare.com/ai-gateway/features/spend-limits/)
- **Cloudflare D1 SQLite Database**: [developers.cloudflare.com/d1/](https://developers.cloudflare.com/d1/)
- **Paddle Developer Docs & Webhook Verification**: [developer.paddle.com/](https://developer.paddle.com/)
- **llms.txt Specification**: [llmstxt.org](https://llmstxt.org/)
- **Full Coding-Agent AI SaaS Stack**: [aisaaskit.app](https://aisaaskit.app)

## License

[MIT](./LICENSE) © 2026 AISaaS Kit Contributors
