import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  auditUrl,
  detectTemplateLeaks,
  evaluateRobotsForAiCrawlers,
  evaluateSeoGeoChecks,
  formatReportMarkdown,
  inspectFaqParity,
  validateLlmsTxtContent,
  validateOgImageRaster,
} from "../src/seo/audit.js";

function buildCompliantHtml(): string {
  const paragraph = Array.from({ length: 165 }, (_, i) => `word${i}`).join(" ");
  return `<!doctype html>
<html lang="en">
<head>
  <title>Edge SaaS Starter — Workers, D1 &amp; GEO CLI</title>
  <meta name="description" content="Open-source Cloudflare Workers + Hono + D1 SaaS starter with Stripe &amp; Paddle webhooks, AI cost guardrails, and 15-point SEO/GEO checks." />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
  <link rel="canonical" href="https://example.com/" />
  <meta property="og:title" content="Edge SaaS Starter" />
  <meta property="og:description" content="Cloudflare Workers SaaS starter with built-in 15-point SEO/GEO checks." />
  <meta property="og:image" content="https://example.com/og-cover.png" />
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"SoftwareApplication","name":"Edge SaaS Starter"}
  </script>
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Does it run on Cloudflare Workers?","acceptedAnswer":{"@type":"Answer","text":"Yes, with zero Node polyfills."}}]}
  </script>
</head>
<body>
  <main>
    <h1>Edge SaaS Starter</h1>
    <p class="answer-capsule"><strong>Short answer:</strong> Minimal Cloudflare Workers + D1 SaaS boilerplate with Stripe, Paddle, and 15-point GEO verification.</p>
    <p>${paragraph}</p>
    <section>
      <h2>Core Capabilities</h2>
      <ul>
        <li>Zero-dependency Stripe and Paddle HMAC-SHA256 webhooks</li>
        <li>Per-tenant AI daily budget circuit breakers</li>
      </ul>
    </section>
    <section>
      <h2>FAQ</h2>
      <details>
        <summary>Does it run on Cloudflare Workers?</summary>
        <p>Yes, with zero Node polyfills.</p>
      </details>
    </section>
  </main>
</body>
</html>`;
}

const GOOD_ROBOTS = `User-agent: GPTBot
Allow: /

User-agent: *
Allow: /
`;

const GOOD_LLMS = `# Edge SaaS Starter

> Minimal MIT Cloudflare Workers starter kit with SEO and GEO checks.

- [Docs](https://example.com/docs): Setup and API guide.
`;

describe("15-point 2026 SEO/GEO & Edge SSR Audit Engine & CLI", () => {
  it("scores 100/100 (15/15) on a fully compliant HTTPS URL via auditUrl", async () => {
    const html = buildCompliantHtml();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response(GOOD_ROBOTS, { status: 200 });
      }
      if (url.endsWith("/llms.txt")) {
        return new Response(GOOD_LLMS, { status: 200 });
      }
      return new Response(html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "strict-transport-security": "max-age=31536000; includeSubDomains",
        },
      });
    };

    const report = await auditUrl("https://example.com/", {
      fetchImpl: mockFetch,
    });

    expect(report.score).toBe(100);
    expect(report.summary).toEqual({
      total: 15,
      applicable: 15,
      passed: 15,
      failed: 0,
      skipped: 0,
    });

    const md = formatReportMarkdown(report);
    expect(md).toContain("# SEO & GEO Audit Report");
    expect(md).toContain("100/100");
    expect(md).toContain("| PASS | GEO | /llms.txt Markdown index present |");
    expect(md).toContain("| PASS | GEO | Robots max-image-preview:large directive |");
    expect(md).toContain("| PASS | SEO | Non-SVG HTTPS og:image preview |");
    expect(md).toContain("| PASS | GEO | FAQPage JSON-LD vs visible <details> parity |");
  });

  it("catches all 15 failure conditions accurately on a broken live HTTPS URL", () => {
    const badHtml = `<!doctype html>
<html>
<head>
  <title>This title is intentionally much longer than sixty characters so SERPs will truncate it</title>
  <meta name="description" content="Too short" />
  <meta name="robots" content="index, follow" />
  <meta property="og:image" content="https://broken.example.com/banner.svg" />
  <link rel="canonical" href="http://insecure.example.com/" />
  <script type="application/ld+json">{ invalid json }</script>
</head>
<body>
  <div id="root">Welcome undefined [object Object]</div>
  <details>
    <summary>Is this FAQ synced with JSON-LD?</summary>
    <p>No FAQPage JSON-LD block exists.</p>
  </details>
  <script>console.log("client-only SPA shell with tons of JS code that must not count as SSR words");</script>
</body>
</html>`;

    const blockingRobots = `User-agent: *
Allow: /

User-agent: ClaudeBot
Disallow: /

User-agent: PerplexityBot
Disallow: /
`;

    const htmlFallbackLlms = `<!doctype html><html><body>404 SPA fallback</body></html>`;

    const report = evaluateSeoGeoChecks({
      target: "https://broken.example.com/",
      mode: "url",
      html: badHtml,
      headers: {
        "strict-transport-security": "max-age=600",
      },
      robots: { status: 200, body: blockingRobots },
      llmsTxt: { status: 200, body: htmlFallbackLlms },
    });

    expect(report.score).toBe(0);
    expect(report.summary.total).toBe(15);
    expect(report.summary.failed).toBe(15);

    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.title_length?.status).toBe("fail");
    expect(byId.meta_description?.status).toBe("fail");
    expect(byId.canonical_url?.status).toBe("fail");
    expect(byId.single_h1?.status).toBe("fail");
    expect(byId.hsts_header?.status).toBe("fail");
    expect(byId.json_ld_valid?.status).toBe("fail");
    expect(byId.ssr_word_count?.status).toBe("fail");
    expect(byId.robots_ai_crawlers?.detail).toContain("ClaudeBot");
    expect(byId.robots_ai_crawlers?.detail).toContain("PerplexityBot");
    expect(byId.llms_txt_present?.detail).toContain("HTML");
    expect(byId.open_graph_and_lang?.status).toBe("fail");
    expect(byId.robots_max_image_preview?.status).toBe("fail");
    expect(byId.og_image_raster?.status).toBe("fail");
    expect(byId.og_image_raster?.detail).toContain(".svg");
    expect(byId.faq_jsonld_parity?.status).toBe("fail");
    expect(byId.no_template_leaks?.status).toBe("fail");
    expect(byId.geo_citation_structure?.status).toBe("fail");
  });

  it("enforces HSTS on live https:// URLs while skipping plain http:// dev URLs and local HTML mode", () => {
    const html = buildCompliantHtml();

    const httpsMissingHsts = evaluateSeoGeoChecks({
      target: "https://example.com/",
      mode: "url",
      html,
      headers: {},
      robots: { status: 200, body: GOOD_ROBOTS },
      llmsTxt: { status: 200, body: GOOD_LLMS },
    });
    expect(
      httpsMissingHsts.checks.find((c) => c.id === "hsts_header")?.status
    ).toBe("fail");

    const httpLocalDev = evaluateSeoGeoChecks({
      target: "http://localhost:8787/",
      mode: "url",
      html,
      headers: {},
      robots: { status: 200, body: GOOD_ROBOTS },
      llmsTxt: { status: 200, body: GOOD_LLMS },
    });
    expect(
      httpLocalDev.checks.find((c) => c.id === "hsts_header")?.status
    ).toBe("skip");
  });

  it("validates FAQPage JSON-LD vs visible <details> 1:1 parity across pass, drift, and skip cases", () => {
    // 1. Neither present -> skip
    const noFaq = inspectFaqParity("<html><body><h1>About</h1></body></html>");
    expect(noFaq.status).toBe("skip");

    // 2. Hidden FAQPage schema spam without visible <details> -> fail
    const hiddenSchema = inspectFaqParity(`
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Q1?","acceptedAnswer":{"@type":"Answer","text":"A1"}}]}
        </script>
      </head><body><h1>Page</h1></body></html>
    `);
    expect(hiddenSchema.status).toBe("fail");
    expect(hiddenSchema.detail).toContain("0 visible <details>");

    // 3. Answer drift between visible <details> and FAQPage JSON-LD -> fail
    const drifted = inspectFaqParity(`
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Pricing?","acceptedAnswer":{"@type":"Answer","text":"$29/mo"}}]}
        </script>
      </head><body>
        <details><summary>Pricing?</summary><p>$49/mo</p></details>
      </body></html>
    `);
    expect(drifted.status).toBe("fail");
    expect(drifted.detail).toContain("answer drift");

    // 4. Exact 1:1 parity (including HTML entities) -> pass
    const synced = inspectFaqParity(`
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Stripe & Paddle?","acceptedAnswer":{"@type":"Answer","text":"Both supported."}}]}
        </script>
      </head><body>
        <details><summary>Stripe &amp; Paddle?</summary><p>Both supported.</p></details>
      </body></html>
    `);
    expect(synced.status).toBe("pass");
  });

  it("validates non-SVG og:image URLs, max-image-preview:large noindex blocks, and template leaks", () => {
    expect(validateOgImageRaster("https://example.com/og.png").valid).toBe(true);
    expect(validateOgImageRaster("https://example.com/og.webp?v=2").valid).toBe(true);
    expect(validateOgImageRaster("https://example.com/og.svg?v=2").valid).toBe(false);
    expect(validateOgImageRaster("data:image/svg+xml;base64,PHN2Zz4=").valid).toBe(false);
    expect(validateOgImageRaster("http://example.com/og.png").valid).toBe(false);
    expect(
      validateOgImageRaster("https://example.com/image", "image/svg+xml").valid
    ).toBe(false);

    // Code block mentioning `undefined` in developer docs must NOT false-positive
    expect(
      detectTemplateLeaks(
        "<html><head><title>SDK Docs</title></head><body><p>Returns <code>undefined</code> when empty.</p></body></html>"
      ).clean
    ).toBe(true);

    // Actual interpolation leaks in title, meta, link, or prose must fail
    const leaked = detectTemplateLeaks(
      '<html><head><title>Hello undefined</title><meta name="description" content="[object Object]" /></head><body><p>Plan: {{user.plan}}</p></body></html>'
    );
    expect(leaked.clean).toBe(false);
    expect(leaked.leaks.length).toBeGreaterThanOrEqual(3);

    // noindex overrides max-image-preview:large and fails check #11
    const noindexReport = evaluateSeoGeoChecks({
      target: "https://example.com/",
      mode: "html",
      html: buildCompliantHtml().replace(
        "index, follow, max-image-preview:large",
        "noindex, max-image-preview:large"
      ),
    });
    expect(
      noindexReport.checks.find((c) => c.id === "robots_max_image_preview")
        ?.status
    ).toBe("fail");
  });

  it("handles RFC 9309 robots.txt specificity and llms.txt validation", () => {
    const selectiveRobots = `User-agent: *
Disallow: /

User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ClaudeBot
User-agent: PerplexityBot
User-agent: Google-Extended
Allow: /
`;
    const res = evaluateRobotsForAiCrawlers(selectiveRobots);
    expect(res.allAllowed).toBe(true);
    expect(res.blocked).toEqual([]);

    const missingOne = selectiveRobots.replace("User-agent: Google-Extended\n", "");
    const res2 = evaluateRobotsForAiCrawlers(missingOne);
    expect(res2.allAllowed).toBe(false);
    expect(res2.blocked).toEqual(["Google-Extended"]);

    expect(validateLlmsTxtContent(GOOD_LLMS).valid).toBe(true);
    expect(validateLlmsTxtContent("").valid).toBe(false);
    expect(
      validateLlmsTxtContent("<html><body>Not Found</body></html>").valid
    ).toBe(false);
  });

  it("runs bin/seo-geo-check.mjs standalone CLI in JSON & Markdown modes with CI exit codes", () => {
    const dir = mkdtempSync(join(tmpdir(), "seo-geo-check-"));
    const cliPath = resolve(process.cwd(), "bin/seo-geo-check.mjs");
    try {
      const goodHtmlPath = join(dir, "index.html");
      writeFileSync(goodHtmlPath, buildCompliantHtml(), "utf8");
      writeFileSync(join(dir, "robots.txt"), GOOD_ROBOTS, "utf8");
      writeFileSync(join(dir, "llms.txt"), GOOD_LLMS, "utf8");

      const jsonOut = execFileSync(
        process.execPath,
        [cliPath, goodHtmlPath, "--format", "json", "--min-score", "100"],
        { encoding: "utf8" }
      );
      const parsed = JSON.parse(jsonOut) as {
        score: number;
        summary: { total: number; passed: number; skipped: number };
      };
      expect(parsed.score).toBe(100);
      expect(parsed.summary.total).toBe(15);
      expect(parsed.summary.passed).toBe(14); // HSTS skipped in local HTML mode
      expect(parsed.summary.skipped).toBe(1);

      const mdOut = execFileSync(
        process.execPath,
        [cliPath, goodHtmlPath, "--format", "markdown"],
        { encoding: "utf8" }
      );
      expect(mdOut).toContain("# SEO & GEO Audit Report");
      expect(mdOut).toContain("100/100");

      // Failing HTML should exit with code 1 when below --min-score
      const badHtmlPath = join(dir, "thin.html");
      writeFileSync(badHtmlPath, "<html><body><p>Thin</p></body></html>", "utf8");
      let exitCode = 0;
      try {
        execFileSync(
          process.execPath,
          [cliPath, badHtmlPath, "--format", "json", "--min-score", "80"],
          { encoding: "utf8" }
        );
      } catch (err) {
        exitCode = (err as { status?: number }).status ?? 0;
      }
      expect(exitCode).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
