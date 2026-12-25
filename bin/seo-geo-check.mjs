#!/usr/bin/env node
/**
 * Zero-dependency 2026 SEO/GEO 15-point gate CLI.
 *
 * Usage:
 *   node bin/seo-geo-check.mjs https://example.com
 *   node bin/seo-geo-check.mjs ./dist/index.html --format json
 *   node bin/seo-geo-check.mjs https://example.com --min-score 90
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import {
  auditUrl,
  evaluateSeoGeoChecks,
  formatReportMarkdown,
} from "../src/seo/audit-core.mjs";

const VERSION = "1.1.0";

function printHelp() {
  console.log(`seo-geo-check v${VERSION} — Zero-dependency 15-point 2026 SEO & GEO audit CLI

Usage:
  seo-geo-check <url-or-html-file> [options]

Options:
  --format <markdown|json>  Output format (default: markdown)
  --min-score <0-100>       Exit with code 1 if score < threshold (default: 80)
  --min-words <n>           Minimum SSR word count threshold (default: 150)
  --robots <path>           Local robots.txt path (for local HTML audits)
  --llms <path>             Local llms.txt path (for local HTML audits)
  --timeout <ms>            HTTP fetch timeout in milliseconds (default: 10000)
  -v, --version             Print version
  -h, --help                Show help

Checks (15):
  1.  Title length (1..60 chars)
  2.  Meta description (50..160 chars)
  3.  HTTPS Canonical URL
  4.  Single semantic <h1>
  5.  HSTS header on live HTTPS URLs (max-age >= 31536000)
  6.  Valid Schema.org JSON-LD
  7.  SSR visible word count (>= 150)
  8.  robots.txt AI crawlers (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended)
  9.  /llms.txt Markdown index present
  10. html[lang] + Open Graph metadata
  11. Robots max-image-preview:large directive (and no accidental noindex)
  12. Non-SVG HTTPS og:image social preview
  13. FAQPage JSON-LD vs visible <details> 1:1 parity
  14. Zero SSR template interpolation leaks (undefined / [object Object])
  15. Edge SSR GEO citation structure (Answer Capsule / <table> / <h2> + list)
`);
}

function parseArgs(argv) {
  const opts = {
    target: "",
    format: "markdown",
    minScore: 80,
    minWords: 150,
    robotsPath: "",
    llmsPath: "",
    timeoutMs: 10_000,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-v" || arg === "--version") {
      opts.version = true;
    } else if (arg === "--format") {
      opts.format = argv[++i] ?? "markdown";
    } else if (arg === "--min-score") {
      opts.minScore = Number.parseInt(argv[++i] ?? "80", 10);
    } else if (arg === "--min-words") {
      opts.minWords = Number.parseInt(argv[++i] ?? "150", 10);
    } else if (arg === "--robots") {
      opts.robotsPath = argv[++i] ?? "";
    } else if (arg === "--llms") {
      opts.llmsPath = argv[++i] ?? "";
    } else if (arg === "--timeout") {
      opts.timeoutMs = Number.parseInt(argv[++i] ?? "10000", 10);
    } else if (!arg.startsWith("-") && !opts.target) {
      opts.target = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (opts.format !== "markdown" && opts.format !== "json") {
    throw new Error(`Invalid --format "${opts.format}". Expected "markdown" or "json".`);
  }
  if (!Number.isFinite(opts.minScore) || opts.minScore < 0 || opts.minScore > 100) {
    throw new Error(`Invalid --min-score. Expected 0..100.`);
  }
  if (!Number.isFinite(opts.minWords) || opts.minWords < 0) {
    throw new Error(`Invalid --min-words. Expected a non-negative integer.`);
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  if (opts.version) {
    console.log(VERSION);
    return;
  }

  if (opts.help || !opts.target) {
    printHelp();
    process.exit(opts.help ? 0 : 2);
  }

  const isUrl = /^https?:\/\//i.test(opts.target);
  let report;

  if (isUrl) {
    report = await auditUrl(opts.target, {
      timeoutMs: opts.timeoutMs,
      minWords: opts.minWords,
    });
  } else {
    const filePath = resolve(process.cwd(), opts.target);
    if (!existsSync(filePath)) {
      console.error(`Error: File not found: ${filePath}`);
      process.exit(2);
    }
    const html = readFileSync(filePath, "utf8");
    const baseDir = dirname(filePath);

    const robotsCandidate = opts.robotsPath
      ? resolve(process.cwd(), opts.robotsPath)
      : resolve(baseDir, "robots.txt");
    const llmsCandidate = opts.llmsPath
      ? resolve(process.cwd(), opts.llmsPath)
      : resolve(baseDir, "llms.txt");

    const robots = existsSync(robotsCandidate)
      ? { status: 200, body: readFileSync(robotsCandidate, "utf8") }
      : null;
    const llmsTxt = existsSync(llmsCandidate)
      ? { status: 200, body: readFileSync(llmsCandidate, "utf8") }
      : null;

    report = evaluateSeoGeoChecks({
      target: opts.target,
      mode: "html",
      html,
      robots,
      llmsTxt,
      minWords: opts.minWords,
    });
  }

  if (opts.format === "json") {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReportMarkdown(report));
  }

  if (report.score < opts.minScore) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`Fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
