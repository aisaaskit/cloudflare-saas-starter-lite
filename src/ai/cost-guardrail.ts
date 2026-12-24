import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types.js";

export interface ModelPricing {
  /** USD per 1,000,000 input tokens */
  inputPerMillionUsd: number;
  /** USD per 1,000,000 output tokens */
  outputPerMillionUsd: number;
}

export const DEFAULT_MODEL_PRICING: Record<string, ModelPricing> = {
  "@cf/meta/llama-3.1-8b-instruct": {
    inputPerMillionUsd: 0.28,
    outputPerMillionUsd: 0.83,
  },
  "gpt-4o-mini": {
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.6,
  },
  "claude-3-5-haiku": {
    inputPerMillionUsd: 0.8,
    outputPerMillionUsd: 4.0,
  },
  "gemini-2.5-flash": {
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
  },
  "gpt-4o": {
    inputPerMillionUsd: 2.5,
    outputPerMillionUsd: 10.0,
  },
};

export interface AiUsageRecord {
  tenantId: string;
  requestId: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  status: "ok" | "error";
  createdAt?: string;
}

export interface UnitEconomicsLogEvent {
  event: "ai_unit_economics";
  decision: "allowed" | "blocked_request_cap" | "blocked_daily_budget";
  tenantId: string;
  requestId: string;
  model: string;
  estimatedCostUsd: number;
  actualCostUsd?: number;
  promptTokens?: number;
  completionTokens?: number;
  dailySpentUsd: number;
  dailyBudgetUsd: number;
  maxRequestCostUsd: number;
  budgetUtilizationPct: number;
  timestamp: string;
}

export interface AiBudgetStore {
  getDailySpendUsd(tenantId: string, utcDayPrefix: string): Promise<number>;
  recordUsage(record: AiUsageRecord): Promise<void>;
}

export class D1AiBudgetStore implements AiBudgetStore {
  constructor(private readonly db: D1Database) {}

  async getDailySpendUsd(tenantId: string, utcDayPrefix: string): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(cost_usd), 0) AS total_usd
         FROM ai_usage_ledger
         WHERE tenant_id = ?1 AND created_at >= ?2`
      )
      .bind(tenantId, `${utcDayPrefix}T00:00:00.000Z`)
      .first<{ total_usd: number }>();

    return Number(row?.total_usd ?? 0);
  }

  async recordUsage(record: AiUsageRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO ai_usage_ledger
         (id, tenant_id, request_id, model, prompt_tokens, completion_tokens, cost_usd, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
      )
      .bind(
        crypto.randomUUID(),
        record.tenantId,
        record.requestId,
        record.model,
        record.promptTokens,
        record.completionTokens,
        record.costUsd,
        record.status,
        record.createdAt ?? new Date().toISOString()
      )
      .run();
  }
}

export class InMemoryAiBudgetStore implements AiBudgetStore {
  private readonly entries: Array<AiUsageRecord & { createdAt: string }> = [];

  async getDailySpendUsd(tenantId: string, utcDayPrefix: string): Promise<number> {
    let total = 0;
    for (const entry of this.entries) {
      if (
        entry.tenantId === tenantId &&
        entry.createdAt.startsWith(utcDayPrefix)
      ) {
        total += entry.costUsd;
      }
    }
    return roundUsd(total);
  }

  async recordUsage(record: AiUsageRecord): Promise<void> {
    this.entries.push({
      ...record,
      createdAt: record.createdAt ?? new Date().toISOString(),
    });
  }

  getAll(): ReadonlyArray<AiUsageRecord & { createdAt: string }> {
    return this.entries;
  }
}

export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function estimateCostUsd(params: {
  model: string;
  promptTokens: number;
  completionTokens: number;
  pricingTable?: Record<string, ModelPricing>;
  fallbackPricing?: ModelPricing;
}): number {
  const table = params.pricingTable ?? DEFAULT_MODEL_PRICING;
  const pricing =
    table[params.model] ??
    params.fallbackPricing ?? {
      inputPerMillionUsd: 1.0,
      outputPerMillionUsd: 3.0,
    };

  const inputCost =
    (Math.max(0, params.promptTokens) / 1_000_000) * pricing.inputPerMillionUsd;
  const outputCost =
    (Math.max(0, params.completionTokens) / 1_000_000) *
    pricing.outputPerMillionUsd;

  return roundUsd(inputCost + outputCost);
}

export function secondsUntilUtcMidnight(now: Date = new Date()): number {
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0
  );
  return Math.max(1, Math.ceil((nextMidnight - now.getTime()) / 1000));
}

export interface AiCostGuardrailOptions {
  /** Hard per-request cap in USD (default: 0.05). */
  maxCostUsd?: number;
  /** Per-tenant daily spend cap in USD (default: 5.0). */
  dailyBudgetUsd?: number;
  /** Optional dynamic daily budget lookup per tenant (e.g., from plan tier). */
  resolveTenantDailyBudgetUsd?: (tenantId: string) => Promise<number>;
  /** Budget ledger store (defaults to D1 if c.env.DB exists, else in-memory). */
  store?: AiBudgetStore;
  /** Optional custom model pricing table. */
  pricingTable?: Record<string, ModelPricing>;
  /** Structured unit-economics logger (defaults to JSON console.log). */
  logger?: (event: UnitEconomicsLogEvent) => void;
  /** Clock provider for deterministic testing. */
  now?: () => Date;
}

interface ParsedAiRequestHint {
  model: string;
  promptTokens: number;
  maxCompletionTokens: number;
  explicitEstimatedCostUsd?: number;
}

async function extractAiRequestHint(req: Request): Promise<ParsedAiRequestHint> {
  const cloned = req.clone();
  try {
    const body = (await cloned.json()) as Record<string, unknown>;
    const model =
      typeof body.model === "string" && body.model.trim()
        ? body.model.trim()
        : "@cf/meta/llama-3.1-8b-instruct";

    const explicitEstimatedCostUsd =
      typeof body.estimatedCostUsd === "number" &&
      Number.isFinite(body.estimatedCostUsd) &&
      body.estimatedCostUsd >= 0
        ? body.estimatedCostUsd
        : undefined;

    let promptTokens =
      typeof body.promptTokens === "number" && Number.isFinite(body.promptTokens)
        ? Math.max(0, Math.floor(body.promptTokens))
        : 0;

    if (promptTokens === 0 && typeof body.prompt === "string") {
      // Conservative heuristic: ~4 chars per token
      promptTokens = Math.max(1, Math.ceil(body.prompt.length / 4));
    }

    const maxCompletionTokens =
      typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens)
        ? Math.max(0, Math.floor(body.maxTokens))
        : 512;

    return {
      model,
      promptTokens,
      maxCompletionTokens,
      explicitEstimatedCostUsd,
    };
  } catch {
    return {
      model: "@cf/meta/llama-3.1-8b-instruct",
      promptTokens: 256,
      maxCompletionTokens: 512,
    };
  }
}

/**
 * AI Cost Guardrail circuit-breaker middleware.
 *
 * Enforces:
 * 1. Single-request cost ceiling (`maxCostUsd`) before calling upstream LLMs.
 * 2. Per-tenant UTC daily spend ceiling (`dailyBudgetUsd`) with Retry-After.
 * 3. Structured JSON unit-economics logging on every allowed/blocked decision.
 */
export function createAiCostGuardrail(
  options: AiCostGuardrailOptions = {}
): MiddlewareHandler<AppEnv> {
  const fallbackStore = new InMemoryAiBudgetStore();
  const emitLog =
    options.logger ?? ((entry: UnitEconomicsLogEvent) => console.log(JSON.stringify(entry)));

  return async (c, next) => {
    const tenantId = c.get("tenantId") ?? "anonymous";
    const requestId = c.get("requestId") ?? crypto.randomUUID();
    const nowDate = options.now ? options.now() : new Date();
    const utcDayPrefix = nowDate.toISOString().slice(0, 10);

    const envMaxReq = Number.parseFloat(
      c.env?.AI_DEFAULT_MAX_REQUEST_COST_USD ?? ""
    );
    const envDaily = Number.parseFloat(
      c.env?.AI_DEFAULT_DAILY_BUDGET_USD ?? ""
    );

    const maxCostUsd =
      options.maxCostUsd ?? (Number.isFinite(envMaxReq) ? envMaxReq : 0.05);
    const dailyBudgetUsd = options.resolveTenantDailyBudgetUsd
      ? await options.resolveTenantDailyBudgetUsd(tenantId)
      : (options.dailyBudgetUsd ?? (Number.isFinite(envDaily) ? envDaily : 5.0));

    const store =
      options.store ?? (c.env?.DB ? new D1AiBudgetStore(c.env.DB) : fallbackStore);

    const hint = await extractAiRequestHint(c.req.raw);
    const estimatedCostUsd =
      hint.explicitEstimatedCostUsd ??
      estimateCostUsd({
        model: hint.model,
        promptTokens: hint.promptTokens,
        completionTokens: hint.maxCompletionTokens,
        pricingTable: options.pricingTable,
      });

    const dailySpentBeforeUsd = await store.getDailySpendUsd(
      tenantId,
      utcDayPrefix
    );

    const utilizationPct =
      dailyBudgetUsd > 0
        ? Math.round((dailySpentBeforeUsd / dailyBudgetUsd) * 10_000) / 100
        : 100;

    // 1. Per-request maxCostUsd circuit breaker
    if (estimatedCostUsd > maxCostUsd) {
      emitLog({
        event: "ai_unit_economics",
        decision: "blocked_request_cap",
        tenantId,
        requestId,
        model: hint.model,
        estimatedCostUsd,
        dailySpentUsd: dailySpentBeforeUsd,
        dailyBudgetUsd,
        maxRequestCostUsd: maxCostUsd,
        budgetUtilizationPct: utilizationPct,
        timestamp: nowDate.toISOString(),
      });

      return c.json(
        {
          error: "AI_REQUEST_COST_LIMIT_EXCEEDED",
          message: `Estimated request cost ($${estimatedCostUsd.toFixed(6)}) exceeds per-request cap ($${maxCostUsd.toFixed(6)}).`,
          estimatedCostUsd,
          maxCostUsd,
          tenantId,
        },
        429
      );
    }

    // 2. Per-tenant daily budget circuit breaker
    if (dailySpentBeforeUsd + estimatedCostUsd > dailyBudgetUsd) {
      const retryAfter = secondsUntilUtcMidnight(nowDate);
      emitLog({
        event: "ai_unit_economics",
        decision: "blocked_daily_budget",
        tenantId,
        requestId,
        model: hint.model,
        estimatedCostUsd,
        dailySpentUsd: dailySpentBeforeUsd,
        dailyBudgetUsd,
        maxRequestCostUsd: maxCostUsd,
        budgetUtilizationPct: utilizationPct,
        timestamp: nowDate.toISOString(),
      });

      c.header("Retry-After", String(retryAfter));
      return c.json(
        {
          error: "AI_DAILY_BUDGET_EXCEEDED",
          message: `Tenant "${tenantId}" daily AI budget ($${dailyBudgetUsd.toFixed(4)}) exhausted.`,
          dailySpentUsd: dailySpentBeforeUsd,
          dailyBudgetUsd,
          estimatedCostUsd,
          retryAfterSeconds: retryAfter,
        },
        429
      );
    }

    let recorded = false;
    c.set("aiGuardrail", {
      tenantId,
      requestId,
      model: hint.model,
      estimatedCostUsd,
      dailySpentBeforeUsd,
      dailyBudgetUsd,
      recordUsage: async (actual) => {
        recorded = true;
        const actualCostUsd =
          actual.actualCostUsd ??
          estimateCostUsd({
            model: hint.model,
            promptTokens: actual.promptTokens,
            completionTokens: actual.completionTokens,
            pricingTable: options.pricingTable,
          });

        await store.recordUsage({
          tenantId,
          requestId,
          model: hint.model,
          promptTokens: actual.promptTokens,
          completionTokens: actual.completionTokens,
          costUsd: actualCostUsd,
          status: actual.status ?? "ok",
          createdAt: nowDate.toISOString(),
        });

        const updatedDailySpend = roundUsd(dailySpentBeforeUsd + actualCostUsd);
        emitLog({
          event: "ai_unit_economics",
          decision: "allowed",
          tenantId,
          requestId,
          model: hint.model,
          estimatedCostUsd,
          actualCostUsd,
          promptTokens: actual.promptTokens,
          completionTokens: actual.completionTokens,
          dailySpentUsd: updatedDailySpend,
          dailyBudgetUsd,
          maxRequestCostUsd: maxCostUsd,
          budgetUtilizationPct:
            dailyBudgetUsd > 0
              ? Math.round((updatedDailySpend / dailyBudgetUsd) * 10_000) / 100
              : 100,
          timestamp: nowDate.toISOString(),
        });
      },
    });

    await next();

    // If handler did not explicitly call recordUsage(), still emit an audit log
    if (!recorded) {
      emitLog({
        event: "ai_unit_economics",
        decision: "allowed",
        tenantId,
        requestId,
        model: hint.model,
        estimatedCostUsd,
        dailySpentUsd: dailySpentBeforeUsd,
        dailyBudgetUsd,
        maxRequestCostUsd: maxCostUsd,
        budgetUtilizationPct: utilizationPct,
        timestamp: nowDate.toISOString(),
      });
    }
  };
}
