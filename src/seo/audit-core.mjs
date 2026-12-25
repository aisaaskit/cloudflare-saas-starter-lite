/**
 * Zero-dependency 2026 SEO + GEO (Generative Engine Optimization) 15-point audit engine.
 * Portable ESM: runs in Node 20+ CLI (`bin/seo-geo-check.mjs`) and Cloudflare Workers.
 */

export const AI_CRAWLERS = Object.freeze([
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
]);

function decodeBasicEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/**
 * Parses HTML tag attributes into a lowercase key -> value map.
 * @param {string} tagSource
 * @returns {Record<string, string>}
 */
function parseAttributes(tagSource) {
  /** @type {Record<string, string>} */
  const attrs = {};
  const attrRe =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  // Skip opening tag name
  const firstSpace = tagSource.search(/\s/);
  if (firstSpace === -1) return attrs;
  const body = tagSource.slice(firstSpace);

  let match;
  while ((match = attrRe.exec(body)) !== null) {
    const key = match[1]?.toLowerCase();
    if (!key) continue;
    const rawVal = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeBasicEntities(rawVal.trim());
  }
  return attrs;
}

/**
 * Extracts all tags matching a tag name (e.g., "meta", "link", "html").
 * @param {string} html
 * @param {string} tagName
 */
function findOpeningTags(html, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "gi");
  const matches = html.match(re) ?? [];
  return matches.map((raw) => ({ raw, attrs: parseAttributes(raw) }));
}

function stripTags(html) {
  return decodeBasicEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractCleanVisibleMarkup(html) {
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const target = bodyMatch ? bodyMatch[1] : html;
  return target
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " "
    );
}

/**
 * Computes visible SSR word count by stripping non-visible blocks and markup.
 * @param {string} html
 */
export function countSsrWords(html) {
  const cleaned = extractCleanVisibleMarkup(html).replace(/<[^>]+>/g, " ");
  const text = decodeBasicEntities(cleaned).replace(/\s+/g, " ").trim();
  if (!text) return 0;
  return text.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/**
 * Parses robots.txt according to RFC 9309 group specificity and evaluates whether
 * each AI crawler is permitted to crawl `/`.
 *
 * @param {string} robotsTxt
 * @param {readonly string[]} [crawlers]
 */
export function evaluateRobotsForAiCrawlers(robotsTxt, crawlers = AI_CRAWLERS) {
  /** @type {Array<{ agents: string[], rules: Array<{ type: 'allow' | 'disallow', path: string }> }>} */
  const groups = [];
  let currentGroup = null;
  let seenRuleInGroup = false;

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) {
      if (currentGroup && seenRuleInGroup) {
        currentGroup = null;
        seenRuleInGroup = false;
      }
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === "user-agent") {
      if (!currentGroup || seenRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenRuleInGroup = false;
      }
      if (value) currentGroup.agents.push(value.toLowerCase());
    } else if (
      (directive === "disallow" || directive === "allow") &&
      currentGroup
    ) {
      seenRuleInGroup = true;
      currentGroup.rules.push({ type: directive, path: value });
    }
  }

  /**
   * Checks whether `path` (default `/`) is allowed for `crawlerName`.
   * @param {string} crawlerName
   * @param {string} path
   */
  function isAllowed(crawlerName, path = "/") {
    const needle = crawlerName.toLowerCase();
    const specificRules = groups
      .filter((g) => g.agents.includes(needle))
      .flatMap((g) => g.rules);
    const wildcardRules = groups
      .filter((g) => g.agents.includes("*"))
      .flatMap((g) => g.rules);

    const activeRules = specificRules.length > 0 ? specificRules : wildcardRules;
    if (activeRules.length === 0) return true;

    let bestLen = -1;
    let bestDecision = true;

    for (const rule of activeRules) {
      if (rule.type === "disallow" && rule.path === "") {
        // RFC 9309: empty Disallow means allow all (lowest specificity)
        continue;
      }
      if (!rule.path) continue;
      const matched = matchRobotsPattern(path, rule.path);
      if (!matched) continue;
      const specificity = rule.path.length;
      if (specificity > bestLen) {
        bestLen = specificity;
        bestDecision = rule.type === "allow";
      } else if (specificity === bestLen && rule.type === "allow") {
        // RFC 9309: equal length Allow overrides Disallow
        bestDecision = true;
      }
    }

    return bestDecision;
  }

  /** @type {Record<string, boolean>} */
  const perCrawler = {};
  const blocked = [];

  for (const bot of crawlers) {
    const allowed = isAllowed(bot, "/");
    perCrawler[bot] = allowed;
    if (!allowed) blocked.push(bot);
  }

  return {
    allAllowed: blocked.length === 0,
    perCrawler,
    blocked,
  };
}

function matchRobotsPattern(path, pattern) {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  const hasEndAnchor = pattern.endsWith("$");
  const normalized = hasEndAnchor
    ? `^${escaped.slice(0, -2)}$`
    : `^${escaped}`;
  try {
    return new RegExp(normalized).test(path);
  } catch {
    return path.startsWith(pattern);
  }
}

/**
 * Validates `/llms.txt` content (must be Markdown, not an HTML 404 fallback).
 * @param {string} content
 */
export function validateLlmsTxtContent(content) {
  const trimmed = content.trim();
  if (!trimmed) {
    return { valid: false, reason: "llms.txt is empty" };
  }
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    return { valid: false, reason: "llms.txt returned HTML instead of Markdown" };
  }
  const hasHeading = /^#\s+\S+/m.test(trimmed);
  const hasLink = /\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/\S+/i.test(trimmed);
  if (trimmed.length < 40 || (!hasHeading && !hasLink)) {
    return {
      valid: false,
      reason:
        "llms.txt is too short or missing a top-level Markdown `#` heading / URL links",
    };
  }
  return {
    valid: true,
    length: trimmed.length,
    hasHeading,
    hasLink,
  };
}

/**
 * Validates that `og:image` is an absolute HTTPS non-SVG raster social preview URL.
 * @param {string} ogImage
 * @param {string} [ogImageType]
 */
export function validateOgImageRaster(ogImage, ogImageType = "") {
  const urlStr = (ogImage ?? "").trim();
  const mime = (ogImageType ?? "").trim().toLowerCase();
  if (!urlStr) {
    return {
      valid: false,
      reason: 'Missing <meta property="og:image"> social preview tag.',
    };
  }
  if (/^data:image\/svg\+xml/i.test(urlStr) || mime === "image/svg+xml") {
    return {
      valid: false,
      reason:
        "og:image uses SVG (X, Slack, Discord, LinkedIn, and AI unfurlers require raster PNG/JPEG/WebP).",
    };
  }
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return {
      valid: false,
      reason: `og:image must be an absolute https:// URL (got "${urlStr}").`,
    };
  }
  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      reason: `og:image must use https:// protocol (got "${urlStr}").`,
    };
  }
  if (/\.svg$/i.test(parsed.pathname)) {
    return {
      valid: false,
      reason: `og:image points to an .svg vector asset ("${parsed.pathname}"); use a raster 1200x630 PNG/JPEG/WebP image.`,
    };
  }
  return {
    valid: true,
    url: urlStr,
  };
}

/**
 * Extracts and validates all JSON-LD blocks from HTML.
 * @param {string} html
 */
function inspectJsonLd(html) {
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const blocks = [];
  const nodes = [];
  const errors = [];
  const types = [];

  let match;
  while ((match = scriptRe.exec(html)) !== null) {
    const attrs = parseAttributes(`<script ${match[1] ?? ""}>`);
    if (attrs.type?.toLowerCase() !== "application/ld+json") continue;
    const rawJson = (match[2] ?? "").trim();
    blocks.push(rawJson);

    try {
      const parsed = JSON.parse(rawJson);
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.["@graph"])
          ? parsed["@graph"].map((node) => ({
              "@context": parsed["@context"],
              ...node,
            }))
          : [parsed];

      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        nodes.push(item);
        const ctx = item["@context"];
        const hasSchemaCtx =
          (typeof ctx === "string" && ctx.toLowerCase().includes("schema.org")) ||
          (Array.isArray(ctx) &&
            ctx.some(
              (c) => typeof c === "string" && c.toLowerCase().includes("schema.org")
            ));
        const itemType = item["@type"];
        if (!hasSchemaCtx && !parsed?.["@context"]) {
          errors.push("JSON-LD block missing schema.org @context");
        }
        if (typeof itemType === "string") {
          types.push(itemType);
        } else if (Array.isArray(itemType)) {
          for (const t of itemType) {
            if (typeof t === "string") types.push(t);
          }
        }
      }
    } catch (err) {
      errors.push(
        `Invalid JSON-LD syntax: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return {
    count: blocks.length,
    valid: blocks.length > 0 && errors.length === 0 && types.length > 0,
    types,
    nodes,
    errors,
  };
}

/**
 * Verifies 1:1 parity between `FAQPage` JSON-LD `mainEntity` Q&A items and visible
 * `<details><summary>Question</summary>Answer</details>` elements in SSR HTML.
 *
 * @param {string} html
 */
export function inspectFaqParity(html) {
  const jsonLd = inspectJsonLd(html);
  /** @type {Array<{ question: string, answer: string }>} */
  const jsonLdFaqs = [];

  for (const node of jsonLd.nodes) {
    const rawType = node["@type"];
    const isFaqPage =
      rawType === "FAQPage" ||
      (Array.isArray(rawType) && rawType.includes("FAQPage"));
    if (!isFaqPage) continue;

    const entities = Array.isArray(node.mainEntity)
      ? node.mainEntity
      : node.mainEntity && typeof node.mainEntity === "object"
        ? [node.mainEntity]
        : [];

    for (const entry of entities) {
      if (!entry || typeof entry !== "object") continue;
      const q = stripTags(String(entry.name ?? ""));
      const accepted =
        entry.acceptedAnswer && typeof entry.acceptedAnswer === "object"
          ? entry.acceptedAnswer
          : {};
      const a = stripTags(String(accepted.text ?? ""));
      jsonLdFaqs.push({ question: q, answer: a });
    }
  }

  const visibleMarkup = extractCleanVisibleMarkup(html);
  /** @type {Array<{ question: string, answer: string }>} */
  const visibleFaqs = [];
  const detailsRe =
    /<details\b[^>]*>[\s\S]*?<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi;
  let match;
  while ((match = detailsRe.exec(visibleMarkup)) !== null) {
    const question = stripTags(match[1] ?? "");
    const answer = stripTags(match[2] ?? "");
    if (question || answer) {
      visibleFaqs.push({ question, answer });
    }
  }

  if (jsonLdFaqs.length === 0 && visibleFaqs.length === 0) {
    return {
      status: /** @type {"skip"} */ ("skip"),
      detail:
        "Skipped (no FAQPage JSON-LD or visible <details> FAQ blocks on this page).",
      jsonLdCount: 0,
      visibleCount: 0,
      mismatches: [],
    };
  }

  /** @type {string[]} */
  const mismatches = [];
  if (jsonLdFaqs.length > 0 && visibleFaqs.length === 0) {
    mismatches.push(
      `FAQPage JSON-LD declares ${jsonLdFaqs.length} item(s) but 0 visible <details><summary> blocks exist in SSR HTML`
    );
  } else if (visibleFaqs.length > 0 && jsonLdFaqs.length === 0) {
    mismatches.push(
      `Found ${visibleFaqs.length} visible <details> FAQ block(s) without matching FAQPage JSON-LD`
    );
  } else if (visibleFaqs.length !== jsonLdFaqs.length) {
    mismatches.push(
      `FAQ count mismatch: ${visibleFaqs.length} visible <details> vs ${jsonLdFaqs.length} FAQPage JSON-LD item(s)`
    );
  } else {
    for (let i = 0; i < visibleFaqs.length; i += 1) {
      const vis = visibleFaqs[i];
      const ld = jsonLdFaqs[i];
      if (vis?.question !== ld?.question) {
        mismatches.push(
          `FAQ #${i + 1} question drift: visible "${vis?.question}" != JSON-LD "${ld?.question}"`
        );
      } else if (vis?.answer !== ld?.answer) {
        mismatches.push(
          `FAQ #${i + 1} answer drift for "${vis?.question}"`
        );
      }
    }
  }

  if (mismatches.length > 0) {
    return {
      status: /** @type {"fail"} */ ("fail"),
      detail: `${mismatches.join("; ")}.`,
      jsonLdCount: jsonLdFaqs.length,
      visibleCount: visibleFaqs.length,
      mismatches,
    };
  }

  return {
    status: /** @type {"pass"} */ ("pass"),
    detail: `${jsonLdFaqs.length} FAQ item(s) verified in 1:1 parity between visible <details> and FAQPage JSON-LD.`,
    jsonLdCount: jsonLdFaqs.length,
    visibleCount: visibleFaqs.length,
    mismatches: [],
  };
}

/**
 * Detects SSR template interpolation leaks (`undefined`, `[object Object]`, unrendered `{{var}}`)
 * across `<title>`, `<meta>`, `<link href>`, and visible SSR body text.
 *
 * @param {string} html
 */
export function detectTemplateLeaks(html) {
  /** @type {string[]} */
  const leaks = [];

  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? stripTags(titleMatch[1] ?? "") : "";
  if (/\bundefined\b/.test(titleText) || titleText.includes("[object Object]")) {
    leaks.push(`<title> contains template leak ("${titleText}")`);
  }

  for (const meta of findOpeningTags(html, "meta")) {
    const content = meta.attrs.content ?? "";
    if (!content) continue;
    if (/\bundefined\b/.test(content) || content.includes("[object Object]")) {
      const label = meta.attrs.name ?? meta.attrs.property ?? "meta";
      leaks.push(`<meta ${label}> contains template leak`);
    }
  }

  for (const link of findOpeningTags(html, "link")) {
    const href = link.attrs.href ?? "";
    if (!href) continue;
    if (
      /(?:^|[/?#&=])undefined(?:[/?#&=]|$)/.test(href) ||
      href.includes("[object Object]")
    ) {
      leaks.push(`<link rel="${link.attrs.rel ?? ""}"> href contains template leak`);
    }
  }

  const visibleMarkup = extractCleanVisibleMarkup(html);
  const visibleTextAll = stripTags(visibleMarkup);
  if (visibleTextAll.includes("[object Object]")) {
    leaks.push('Visible SSR HTML contains literal "[object Object]"');
  }
  if (/\{\{\s*[a-zA-Z_$][\w$.]*\s*\}\}/.test(visibleTextAll)) {
    leaks.push("Visible SSR HTML contains unrendered {{...}} template expression");
  }

  // Strip <code> and <pre> before checking bare `undefined` so developer docs stay clean
  const proseWithoutCode = stripTags(
    visibleMarkup.replace(/<(code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
  );
  if (/\bundefined\b/.test(proseWithoutCode)) {
    leaks.push('Visible SSR HTML contains literal "undefined"');
  }

  return {
    clean: leaks.length === 0,
    leaks,
  };
}

/**
 * Inspects initial SSR HTML for structured GEO citation blocks (Answer Capsules,
 * semantic comparison tables, definition lists, or section headings + fact lists).
 *
 * @param {string} html
 */
function inspectGeoCitationStructure(html) {
  const visibleMarkup = extractCleanVisibleMarkup(html);
  const visibleText = stripTags(visibleMarkup);

  const hasAnswerCapsule =
    /\b(?:short\s+answer|tl;dr)\s*:/i.test(visibleText) ||
    /\bclass\s*=\s*["'][^"']*\b(?:answer-capsule|geo-capsule)\b[^"']*["']/i.test(
      visibleMarkup
    );
  const hasSemanticTable =
    /<table\b[^>]*>[\s\S]*?<(?:th|thead)\b/i.test(visibleMarkup);
  const hasDefinitionList =
    /<dl\b[^>]*>[\s\S]*?<dt\b[\s\S]*?<dd\b/i.test(visibleMarkup);
  const hasSectionFactList =
    /<h[23]\b[^>]*>[\s\S]*?<\/h[23]>/i.test(visibleMarkup) &&
    /<(?:ul|ol)\b[^>]*>[\s\S]*?<li\b/i.test(visibleMarkup);

  const signals = [];
  if (hasAnswerCapsule) signals.push("Answer Capsule");
  if (hasSemanticTable) signals.push("semantic <table>");
  if (hasDefinitionList) signals.push("<dl> facts");
  if (hasSectionFactList) signals.push("<h2> + <ul>/<ol> structure");

  return {
    ready: signals.length > 0,
    signals,
  };
}

/**
 * Runs all 15 2026 SEO/GEO & Edge SSR gate checks on HTML + optional HTTP headers, robots.txt, and llms.txt.
 *
 * @param {object} input
 * @param {string} input.target
 * @param {"url" | "html"} input.mode
 * @param {string} input.html
 * @param {Record<string, string>} [input.headers]
 * @param {{ status: number, body: string } | null} [input.robots]
 * @param {{ status: number, body: string } | null} [input.llmsTxt]
 * @param {number} [input.minWords]
 */
export function evaluateSeoGeoChecks(input) {
  const html = input.html ?? "";
  const minWords = input.minWords ?? 150;
  const headers = Object.fromEntries(
    Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );

  /** @type {Array<{ id: string, label: string, category: "seo" | "geo" | "security", status: "pass" | "fail" | "skip", detail: string, value?: unknown }>} */
  const checks = [];

  // 1. Title length (1..60 chars)
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? stripTags(titleMatch[1] ?? "") : "";
  const titlePass = titleText.length > 0 && titleText.length <= 60;
  checks.push({
    id: "title_length",
    label: "Title length (1..60 chars)",
    category: "seo",
    status: titlePass ? "pass" : "fail",
    detail: !titleText
      ? "Missing <title> tag."
      : titlePass
        ? `${titleText.length} chars: "${titleText}"`
        : `${titleText.length} chars (exceeds 60-char SERP limit): "${titleText}"`,
    value: titleText.length,
  });

  // 2. Meta description (50..160 chars)
  const metaTags = findOpeningTags(html, "meta");
  const descTag = metaTags.find(
    (m) => m.attrs.name?.toLowerCase() === "description"
  );
  const descText = descTag?.attrs.content?.trim() ?? "";
  const descPass = descText.length >= 50 && descText.length <= 160;
  checks.push({
    id: "meta_description",
    label: "Meta description (50..160 chars)",
    category: "seo",
    status: descPass ? "pass" : "fail",
    detail: !descText
      ? 'Missing <meta name="description">.'
      : descPass
        ? `${descText.length} chars (within 50..160).`
        : `${descText.length} chars (expected 50..160).`,
    value: descText.length,
  });

  // 3. Canonical URL
  const linkTags = findOpeningTags(html, "link");
  const canonicalTag = linkTags.find((l) =>
    (l.attrs.rel ?? "")
      .toLowerCase()
      .split(/\s+/)
      .includes("canonical")
  );
  const canonicalHref = canonicalTag?.attrs.href?.trim() ?? "";
  let canonicalValid = false;
  if (canonicalHref) {
    try {
      const parsed = new URL(canonicalHref);
      canonicalValid = parsed.protocol === "https:";
    } catch {
      canonicalValid = false;
    }
  }
  checks.push({
    id: "canonical_url",
    label: "HTTPS Canonical URL",
    category: "seo",
    status: canonicalValid ? "pass" : "fail",
    detail: !canonicalHref
      ? 'Missing <link rel="canonical">.'
      : canonicalValid
        ? `Canonical: ${canonicalHref}`
        : `Canonical must be an absolute https:// URL (got "${canonicalHref}").`,
    value: canonicalHref || null,
  });

  // 4. Single H1
  const h1Matches = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(
    (m) => stripTags(m[1] ?? "")
  );
  const nonEmptyH1s = h1Matches.filter((h) => h.length > 0);
  const h1Pass = nonEmptyH1s.length === 1;
  checks.push({
    id: "single_h1",
    label: "Single semantic <h1>",
    category: "seo",
    status: h1Pass ? "pass" : "fail",
    detail: h1Pass
      ? `1 <h1> found: "${nonEmptyH1s[0]}"`
      : `Found ${nonEmptyH1s.length} non-empty <h1> tags (expected exactly 1).`,
    value: nonEmptyH1s.length,
  });

  // 5. HSTS Header on live HTTPS URLs
  const hstsHeader = headers["strict-transport-security"] ?? "";
  const isNonHttpsUrl =
    input.mode === "url" && /^http:\/\//i.test(input.target ?? "");
  if (input.mode === "html" && !hstsHeader) {
    checks.push({
      id: "hsts_header",
      label: "HSTS response header on HTTPS (max-age >= 31536000)",
      category: "security",
      status: "skip",
      detail: "Skipped in local HTML mode (no HTTP response headers).",
      value: null,
    });
  } else if (isNonHttpsUrl && !hstsHeader) {
    checks.push({
      id: "hsts_header",
      label: "HSTS response header on HTTPS (max-age >= 31536000)",
      category: "security",
      status: "skip",
      detail: "Skipped on plain http:// URL (HSTS is enforced on live https:// URLs).",
      value: null,
    });
  } else {
    const maxAgeMatch = hstsHeader.match(/max-age=(\d+)/i);
    const maxAge = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) : 0;
    const hstsPass = maxAge >= 31_536_000;
    checks.push({
      id: "hsts_header",
      label: "HSTS response header on HTTPS (max-age >= 31536000)",
      category: "security",
      status: hstsPass ? "pass" : "fail",
      detail: !hstsHeader
        ? "Missing Strict-Transport-Security header on HTTPS response."
        : hstsPass
          ? `HSTS active (${hstsHeader}).`
          : `HSTS max-age too low (${maxAge} < 31536000).`,
      value: maxAge,
    });
  }

  // 6. Valid JSON-LD structured data
  const jsonLd = inspectJsonLd(html);
  checks.push({
    id: "json_ld_valid",
    label: "Valid Schema.org JSON-LD",
    category: "geo",
    status: jsonLd.valid ? "pass" : "fail",
    detail: jsonLd.valid
      ? `${jsonLd.count} valid block(s): ${jsonLd.types.join(", ")}`
      : jsonLd.count === 0
        ? 'Missing <script type="application/ld+json"> structured data.'
        : jsonLd.errors.join("; ") || "JSON-LD missing @type.",
    value: { count: jsonLd.count, types: jsonLd.types },
  });

  // 7. SSR Word Count (anti-thin-page / anti-blank-SPA check)
  const ssrWords = countSsrWords(html);
  const ssrPass = ssrWords >= minWords;
  checks.push({
    id: "ssr_word_count",
    label: `SSR visible word count (>= ${minWords})`,
    category: "geo",
    status: ssrPass ? "pass" : "fail",
    detail: ssrPass
      ? `${ssrWords} SSR words rendered in initial HTML.`
      : `${ssrWords} SSR words (< ${minWords} minimum; check for thin copy or client-only SPA rendering).`,
    value: ssrWords,
  });

  // 8. robots.txt AI crawler access (5 major AI answer engines)
  if (input.robots === undefined || input.robots === null) {
    checks.push({
      id: "robots_ai_crawlers",
      label: "robots.txt allows AI search crawlers",
      category: "geo",
      status: "skip",
      detail:
        "Skipped in local HTML mode (pass --robots <file> or place robots.txt beside HTML).",
      value: null,
    });
  } else if (input.robots.status >= 400 || input.robots.status === 0) {
    checks.push({
      id: "robots_ai_crawlers",
      label: "robots.txt allows AI search crawlers",
      category: "geo",
      status: "fail",
      detail: `robots.txt returned HTTP ${input.robots.status}; publish an explicit /robots.txt allowing ${AI_CRAWLERS.join(", ")}.`,
      value: { status: input.robots.status },
    });
  } else {
    const evalRobots = evaluateRobotsForAiCrawlers(input.robots.body);
    checks.push({
      id: "robots_ai_crawlers",
      label: "robots.txt allows AI search crawlers",
      category: "geo",
      status: evalRobots.allAllowed ? "pass" : "fail",
      detail: evalRobots.allAllowed
        ? `All 5 AI crawlers allowed: ${AI_CRAWLERS.join(", ")}.`
        : `Blocked AI crawlers: ${evalRobots.blocked.join(", ")}.`,
      value: evalRobots.perCrawler,
    });
  }

  // 9. /llms.txt existence & Markdown validation
  if (input.llmsTxt === undefined || input.llmsTxt === null) {
    checks.push({
      id: "llms_txt_present",
      label: "/llms.txt Markdown index present",
      category: "geo",
      status: "skip",
      detail:
        "Skipped in local HTML mode (pass --llms <file> or place llms.txt beside HTML).",
      value: null,
    });
  } else if (input.llmsTxt.status !== 200) {
    checks.push({
      id: "llms_txt_present",
      label: "/llms.txt Markdown index present",
      category: "geo",
      status: "fail",
      detail: `/llms.txt returned HTTP ${input.llmsTxt.status} (expected 200 Markdown).`,
      value: { status: input.llmsTxt.status },
    });
  } else {
    const llmsCheck = validateLlmsTxtContent(input.llmsTxt.body);
    checks.push({
      id: "llms_txt_present",
      label: "/llms.txt Markdown index present",
      category: "geo",
      status: llmsCheck.valid ? "pass" : "fail",
      detail: llmsCheck.valid
        ? `/llms.txt present (${llmsCheck.length} bytes of Markdown).`
        : llmsCheck.reason ?? "Invalid /llms.txt content.",
      value: llmsCheck,
    });
  }

  // 10. html[lang] + Open Graph entity tags
  const htmlTag = findOpeningTags(html, "html")[0];
  const lang = htmlTag?.attrs.lang?.trim() ?? "";
  const ogTitle =
    metaTags.find((m) => m.attrs.property?.toLowerCase() === "og:title")?.attrs
      .content ?? "";
  const ogDesc =
    metaTags.find((m) => m.attrs.property?.toLowerCase() === "og:description")
      ?.attrs.content ?? "";
  const ogMissing = [];
  if (!lang) ogMissing.push("html[lang]");
  if (!ogTitle) ogMissing.push("og:title");
  if (!ogDesc) ogMissing.push("og:description");
  const ogPass = ogMissing.length === 0;

  checks.push({
    id: "open_graph_and_lang",
    label: "Document lang & Open Graph metadata",
    category: "seo",
    status: ogPass ? "pass" : "fail",
    detail: ogPass
      ? `lang="${lang}", og:title & og:description present.`
      : `Missing: ${ogMissing.join(", ")}.`,
    value: { lang: lang || null, hasOgTitle: !!ogTitle, hasOgDescription: !!ogDesc },
  });

  // 11. Robots max-image-preview:large directive (and no accidental noindex)
  const robotsMetaContents = metaTags
    .filter((m) => {
      const n = m.attrs.name?.toLowerCase();
      return n === "robots" || n === "googlebot";
    })
    .map((m) => m.attrs.content ?? "");
  const xRobotsHeader = headers["x-robots-tag"] ?? "";
  const combinedRobots = [...robotsMetaContents, xRobotsHeader]
    .filter(Boolean)
    .join(", ");
  const hasNoindex = /\b(?:noindex|none)\b/i.test(combinedRobots);
  const hasMaxImagePreview = /max-image-preview\s*:\s*large/i.test(combinedRobots);
  const maxImagePass = !hasNoindex && hasMaxImagePreview;
  checks.push({
    id: "robots_max_image_preview",
    label: "Robots max-image-preview:large directive",
    category: "geo",
    status: maxImagePass ? "pass" : "fail",
    detail: hasNoindex
      ? `Page is blocked from indexing (${combinedRobots}).`
      : hasMaxImagePreview
        ? `max-image-preview:large active (${combinedRobots}).`
        : 'Missing max-image-preview:large in <meta name="robots"> or X-Robots-Tag.',
    value: { hasMaxImagePreview, hasNoindex },
  });

  // 12. Non-SVG raster og:image social & AI preview
  const ogImageTag = metaTags.find((m) => {
    const k = (m.attrs.property ?? m.attrs.name ?? "").toLowerCase();
    return k === "og:image";
  });
  const ogImageTypeTag = metaTags.find((m) => {
    const k = (m.attrs.property ?? m.attrs.name ?? "").toLowerCase();
    return k === "og:image:type";
  });
  const ogImageCheck = validateOgImageRaster(
    ogImageTag?.attrs.content ?? "",
    ogImageTypeTag?.attrs.content ?? ""
  );
  checks.push({
    id: "og_image_raster",
    label: "Non-SVG HTTPS og:image preview",
    category: "seo",
    status: ogImageCheck.valid ? "pass" : "fail",
    detail: ogImageCheck.valid
      ? `Raster og:image ready: ${ogImageCheck.url}`
      : ogImageCheck.reason ?? "Invalid og:image.",
    value: ogImageCheck.url ?? null,
  });

  // 13. FAQPage JSON-LD vs visible <details> 1:1 parity
  const faqParity = inspectFaqParity(html);
  checks.push({
    id: "faq_jsonld_parity",
    label: "FAQPage JSON-LD vs visible <details> parity",
    category: "geo",
    status: faqParity.status,
    detail: faqParity.detail,
    value: {
      jsonLdCount: faqParity.jsonLdCount,
      visibleCount: faqParity.visibleCount,
      mismatches: faqParity.mismatches,
    },
  });

  // 14. Zero SSR template interpolation leaks (`undefined` / `[object Object]`)
  const leakCheck = detectTemplateLeaks(html);
  checks.push({
    id: "no_template_leaks",
    label: "Zero SSR template interpolation leaks",
    category: "seo",
    status: leakCheck.clean ? "pass" : "fail",
    detail: leakCheck.clean
      ? 'Zero literal "undefined", "[object Object]", or unrendered "{{...}}" leaks.'
      : `${leakCheck.leaks.join("; ")}.`,
    value: leakCheck.leaks,
  });

  // 15. Edge SSR GEO citation structure (Answer Capsule / semantic <table> / structured sections)
  const geoStructure = inspectGeoCitationStructure(html);
  checks.push({
    id: "geo_citation_structure",
    label: "Edge SSR GEO citation structure",
    category: "geo",
    status: geoStructure.ready ? "pass" : "fail",
    detail: geoStructure.ready
      ? `Extractable SSR GEO structure present: ${geoStructure.signals.join(", ")}.`
      : "Missing SSR GEO citation blocks (add an Answer Capsule, semantic <table>, or <h2> + <ul>/<ol> fact list).",
    value: geoStructure.signals,
  });

  const passed = checks.filter((c) => c.status === "pass").length;
  const failed = checks.filter((c) => c.status === "fail").length;
  const skipped = checks.filter((c) => c.status === "skip").length;
  const applicable = passed + failed;
  const score = applicable > 0 ? Math.round((passed / applicable) * 100) : 0;

  return {
    target: input.target,
    mode: input.mode,
    auditedAt: new Date().toISOString(),
    score,
    summary: {
      total: checks.length,
      applicable,
      passed,
      failed,
      skipped,
    },
    checks,
  };
}

/**
 * Fetches a live URL plus its origin `/robots.txt` and `/llms.txt`, then runs all 15 checks.
 *
 * @param {string} targetUrl
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, minWords?: number, userAgent?: string }} [options]
 */
export async function auditUrl(targetUrl, options = {}) {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const userAgent =
    options.userAgent ??
    "seo-geo-check/1.1 (+https://github.com/aisaaskit/cloudflare-saas-starter-lite)";

  const parsedUrl = new URL(targetUrl);
  const origin = parsedUrl.origin;

  async function safeFetch(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        headers: { "user-agent": userAgent, accept: "text/html,text/plain,*/*" },
        redirect: "follow",
        signal: controller.signal,
      });
      const body = await res.text();
      /** @type {Record<string, string>} */
      const hdrs = {};
      res.headers.forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
      return { status: res.status, body, headers: hdrs };
    } finally {
      clearTimeout(timer);
    }
  }

  const [pageRes, robotsRes, llmsRes] = await Promise.all([
    safeFetch(parsedUrl.toString()),
    safeFetch(`${origin}/robots.txt`).catch(() => ({
      status: 0,
      body: "",
      headers: {},
    })),
    safeFetch(`${origin}/llms.txt`).catch(() => ({
      status: 0,
      body: "",
      headers: {},
    })),
  ]);

  return evaluateSeoGeoChecks({
    target: parsedUrl.toString(),
    mode: "url",
    html: pageRes.body,
    headers: pageRes.headers,
    robots: { status: robotsRes.status, body: robotsRes.body },
    llmsTxt: { status: llmsRes.status, body: llmsRes.body },
    minWords: options.minWords,
  });
}

/**
 * Renders an audit report as a GitHub-Flavored Markdown scorecard.
 * @param {ReturnType<typeof evaluateSeoGeoChecks>} report
 */
export function formatReportMarkdown(report) {
  const lines = [
    `# SEO & GEO Audit Report`,
    ``,
    `- **Target**: \`${report.target}\``,
    `- **Score**: **${report.score}/100** (${report.summary.passed}/${report.summary.applicable} passed, ${report.summary.failed} failed, ${report.summary.skipped} skipped)`,
    `- **Audited At**: ${report.auditedAt}`,
    ``,
    `| Status | Category | Check | Details |`,
    `| --- | --- | --- | --- |`,
  ];

  for (const check of report.checks) {
    const icon =
      check.status === "pass"
        ? "PASS"
        : check.status === "fail"
          ? "FAIL"
          : "SKIP";
    const safeDetail = String(check.detail).replace(/\|/g, "\\|");
    lines.push(
      `| ${icon} | ${check.category.toUpperCase()} | ${check.label} | ${safeDetail} |`
    );
  }

  return lines.join("\n");
}
