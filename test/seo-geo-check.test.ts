import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  auditUrl,
  evaluateRobotsForAiCrawlers,
  evaluateSeoGeoChecks,
  formatReportMarkdown,
  validateLlmsTxtContent,
} from "../src/seo/audit.js";

function buildCompliantHtml(): string {
  const paragraph = Array.from({ length: 165 }, (_, i) => `word${i}`).join(" ");
  return `<!doctype html>
<html lang="en">
<head>
  <title>Edge SaaS Starter — Workers, D1 &amp; GEO CLI</title>
  <meta name="description" content="Open-source Cloudflare Workers + Hono + D1 SaaS starter with Paddle webhooks, AI cost guardrails, and SEO/GEO checks." />
  <link rel="canonical" href="https://example.com/" />
  <meta property="og:title" content="Edge SaaS Starter" />
  <meta property="og:description" content="Cloudflare Workers SaaS starter with built-in SEO/GEO checks." />
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"SoftwareApplication","name":"Edge SaaS Starter"}
  </script>
</head>
<body>
  <main>
    <h1>Edge SaaS Starter</h1>
    <p>${paragraph}</p>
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

describe("10-point 2026 SEO/GEO Audit Engine & CLI", () => {
  it("scores 100/100 on a fully compliant URL via auditUrl", async () => {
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
      total: 10,
      applicable: 10,
      passed: 10,
      failed: 0,
      skipped: 0,
    });

    const md = formatReportMarkdown(report);
    expect(md).toContain("# SEO & GEO Audit Report");
    expect(md).toContain("100/100");
    expect(md).toContain("| PASS | GEO | /llms.txt Markdown index present |");
  });

  it("catches all 10 failure conditions accurately", () => {
    const badHtml = `<!doctype html>
<html>
<head>
  <title>This title is intentionally much longer than sixty characters so SERPs will truncate it</title>
  <meta name="description" content="Too short" />
  <link rel="canonical" href="http://insecure.example.com/" />
  <script type="application/ld+json">{ invalid json }</script>
</head>
<body>
  <div id="root"></div>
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
    expect(report.summary.failed).toBe(10);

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
  });

  it("handles RFC 9309 robots.txt specificity (specific Allow overrides wildcard Disallow)", () => {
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
  });

  it("validates llms.txt Markdown vs empty or HTML payloads", () => {
    expect(validateLlmsTxtContent(GOOD_LLMS).valid).toBe(true);
    expect(validateLlmsTxtContent("").valid).toBe(false);
    expect(validateLlmsTxtContent("<html><body>Not Found</body></html>").valid).toBe(
      false
    );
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
      const parsed = JSON.parse(jsonOut) as { score: number; summary: { passed: number } };
      expect(parsed.score).toBe(100);
      expect(parsed.summary.passed).toBe(9); // HSTS skipped in local HTML mode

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
