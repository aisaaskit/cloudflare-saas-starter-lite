import { describe, expect, it } from "vitest";
import {
  InMemoryAiBudgetStore,
  type UnitEconomicsLogEvent,
} from "../src/ai/cost-guardrail.js";
import { createApp } from "../src/index.js";

describe("AI Cost Guardrail middleware", () => {
  it("allows requests within caps and logs structured unit economics", async () => {
    const store = new InMemoryAiBudgetStore();
    const logs: UnitEconomicsLogEvent[] = [];
    const fixedNow = () => new Date("2026-12-24T10:00:00.000Z");

    const app = createApp({
      aiBudgetStore: store,
      aiMaxRequestCostUsd: 0.05,
      aiDailyBudgetUsd: 1.0,
      aiLogger: (evt) => logs.push(evt),
      now: fixedNow,
    });

    const res = await app.request("https://example.com/api/ai/complete", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "tenant-alpha",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        prompt: "Summarize this SaaS changelog in two bullets.",
        maxTokens: 256,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      tenantId: string;
      usage: { actualCostUsd: number };
    };
    expect(body.ok).toBe(true);
    expect(body.tenantId).toBe("tenant-alpha");
    expect(body.usage.actualCostUsd).toBeGreaterThan(0);

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      event: "ai_unit_economics",
      decision: "allowed",
      tenantId: "tenant-alpha",
      model: "gpt-4o-mini",
    });
    expect(store.getAll()).toHaveLength(1);
  });

  it("circuit-breaks requests exceeding per-request maxCostUsd", async () => {
    const store = new InMemoryAiBudgetStore();
    const logs: UnitEconomicsLogEvent[] = [];

    const app = createApp({
      aiBudgetStore: store,
      aiMaxRequestCostUsd: 0.02,
      aiDailyBudgetUsd: 10.0,
      aiLogger: (evt) => logs.push(evt),
      now: () => new Date("2026-12-24T10:00:00.000Z"),
    });

    // gpt-4o with 10,000 prompt tokens + 4,000 max completion tokens = $0.065 > $0.02 cap
    const res = await app.request("https://example.com/api/ai/complete", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "tenant-alpha",
      },
      body: JSON.stringify({
        model: "gpt-4o",
        promptTokens: 10_000,
        maxTokens: 4_000,
      }),
    });

    expect(res.status).toBe(429);
    const json = (await res.json()) as { error: string; maxCostUsd: number };
    expect(json.error).toBe("AI_REQUEST_COST_LIMIT_EXCEEDED");
    expect(json.maxCostUsd).toBe(0.02);
    expect(store.getAll()).toHaveLength(0);
    expect(logs[0]?.decision).toBe("blocked_request_cap");
  });

  it("circuit-breaks per-tenant daily budget without affecting other tenants", async () => {
    const store = new InMemoryAiBudgetStore();
    const logs: UnitEconomicsLogEvent[] = [];
    const now = () => new Date("2026-12-24T22:00:00.000Z");

    // Pre-seed $0.99 spent today for tenant-a
    await store.recordUsage({
      tenantId: "tenant-a",
      requestId: "req-prev",
      model: "gpt-4o",
      promptTokens: 100_000,
      completionTokens: 74_000,
      costUsd: 0.99,
      status: "ok",
      createdAt: "2026-12-24T08:00:00.000Z",
    });

    const app = createApp({
      aiBudgetStore: store,
      aiMaxRequestCostUsd: 0.05,
      aiDailyBudgetUsd: 1.0,
      aiLogger: (evt) => logs.push(evt),
      now,
    });

    // tenant-a tries a $0.02 request -> exceeds $1.00 daily budget
    const blockedA = await app.request("https://example.com/api/ai/complete", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "tenant-a",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        estimatedCostUsd: 0.02,
      }),
    });

    expect(blockedA.status).toBe(429);
    expect(blockedA.headers.get("retry-after")).toBe("7200");
    expect(await blockedA.json()).toMatchObject({
      error: "AI_DAILY_BUDGET_EXCEEDED",
      dailySpentUsd: 0.99,
      dailyBudgetUsd: 1.0,
    });
    expect(logs.at(-1)?.decision).toBe("blocked_daily_budget");

    // tenant-b has its own fresh $1.00 daily budget and succeeds
    const allowedB = await app.request("https://example.com/api/ai/complete", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": "tenant-b",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        prompt: "Hello from tenant B",
      }),
    });

    expect(allowedB.status).toBe(200);
    expect(logs.at(-1)).toMatchObject({
      decision: "allowed",
      tenantId: "tenant-b",
    });
  });
});
