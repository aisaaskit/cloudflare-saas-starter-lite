export interface AppBindings {
  DB?: D1Database;
  STRIPE_WEBHOOK_SECRET?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  AI_DEFAULT_MAX_REQUEST_COST_USD?: string;
  AI_DEFAULT_DAILY_BUDGET_USD?: string;
  ENVIRONMENT?: string;
  APP_ORIGIN?: string;
}

export interface AiGuardrailContext {
  tenantId: string;
  requestId: string;
  model: string;
  estimatedCostUsd: number;
  dailySpentBeforeUsd: number;
  dailyBudgetUsd: number;
  recordUsage: (actual: {
    promptTokens: number;
    completionTokens: number;
    actualCostUsd?: number;
    status?: "ok" | "error";
  }) => Promise<void>;
}

export interface AppVariables {
  requestId: string;
  tenantId?: string;
  aiGuardrail?: AiGuardrailContext;
}

export interface AppEnv {
  Bindings: AppBindings;
  Variables: AppVariables;
}
