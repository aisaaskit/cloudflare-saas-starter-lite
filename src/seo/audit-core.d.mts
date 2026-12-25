export declare const AI_CRAWLERS: readonly [
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
];

export type SeoGeoCheckStatus = "pass" | "fail" | "skip";
export type SeoGeoCheckCategory = "seo" | "geo" | "security";

export interface SeoGeoCheckResult {
  id: string;
  label: string;
  category: SeoGeoCheckCategory;
  status: SeoGeoCheckStatus;
  detail: string;
  value?: unknown;
}

export interface SeoGeoAuditSummary {
  total: number;
  applicable: number;
  passed: number;
  failed: number;
  skipped: number;
}

export interface SeoGeoAuditReport {
  target: string;
  mode: "url" | "html";
  auditedAt: string;
  score: number;
  summary: SeoGeoAuditSummary;
  checks: SeoGeoCheckResult[];
}

export interface RobotsEvaluationResult {
  allAllowed: boolean;
  perCrawler: Record<string, boolean>;
  blocked: string[];
}

export interface LlmsTxtValidationResult {
  valid: boolean;
  reason?: string;
  length?: number;
  hasHeading?: boolean;
  hasLink?: boolean;
}

export interface OgImageValidationResult {
  valid: boolean;
  url?: string;
  reason?: string;
}

export interface FaqParityResult {
  status: SeoGeoCheckStatus;
  detail: string;
  jsonLdCount: number;
  visibleCount: number;
  mismatches: string[];
}

export interface TemplateLeakResult {
  clean: boolean;
  leaks: string[];
}

export interface EvaluateSeoGeoInput {
  target: string;
  mode: "url" | "html";
  html: string;
  headers?: Record<string, string>;
  robots?: { status: number; body: string } | null;
  llmsTxt?: { status: number; body: string } | null;
  minWords?: number;
}

export interface AuditUrlOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  minWords?: number;
  userAgent?: string;
}

export declare function countSsrWords(html: string): number;

export declare function evaluateRobotsForAiCrawlers(
  robotsTxt: string,
  crawlers?: readonly string[]
): RobotsEvaluationResult;

export declare function validateLlmsTxtContent(
  content: string
): LlmsTxtValidationResult;

export declare function validateOgImageRaster(
  ogImage: string,
  ogImageType?: string
): OgImageValidationResult;

export declare function inspectFaqParity(html: string): FaqParityResult;

export declare function detectTemplateLeaks(html: string): TemplateLeakResult;

export declare function evaluateSeoGeoChecks(
  input: EvaluateSeoGeoInput
): SeoGeoAuditReport;

export declare function auditUrl(
  targetUrl: string,
  options?: AuditUrlOptions
): Promise<SeoGeoAuditReport>;

export declare function formatReportMarkdown(report: SeoGeoAuditReport): string;
