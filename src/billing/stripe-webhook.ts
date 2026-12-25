/**
 * Zero-dependency Stripe Webhook HMAC-SHA256 verification and idempotent
 * processing using the standard Web Crypto API (Cloudflare Workers + Node 20+).
 *
 * Official spec: https://docs.stripe.com/webhooks/signatures
 */

import { sha256Hex, timingSafeEqualBytes } from "./paddle-webhook.js";

export interface ParsedStripeSignature {
  timestamp: number;
  signatures: string[];
}

export interface VerifyStripeWebhookOptions {
  rawBody: string;
  signatureHeader: string | null | undefined;
  secret: string;
  /** Current Unix timestamp in seconds (defaults to Date.now() / 1000). */
  nowSeconds?: number;
  /** Maximum allowed age of the webhook timestamp in seconds (default: 300). */
  maxAgeSeconds?: number;
  /** Maximum allowed future clock skew in seconds (default: 60). */
  maxFutureSkewSeconds?: number;
}

export interface VerifyStripeWebhookResult {
  valid: boolean;
  reason?:
    | "MISSING_SIGNATURE_HEADER"
    | "MISSING_SECRET"
    | "MALFORMED_SIGNATURE_HEADER"
    | "TIMESTAMP_EXPIRED"
    | "TIMESTAMP_IN_FUTURE"
    | "SIGNATURE_MISMATCH";
  timestamp?: number;
}

export interface StripeWebhookEvent<TObject = Record<string, unknown>> {
  id: string;
  type: string;
  created: number;
  livemode?: boolean;
  api_version?: string | null;
  data: {
    object: TObject;
  };
}

export interface StripeEventStore {
  /**
   * Atomically claims a Stripe event ID (`evt_...`).
   * Returns `true` if newly claimed, `false` if this event ID was already recorded.
   */
  claimEvent(record: {
    eventId: string;
    eventType: string;
    tenantId: string | null;
    createdUnix: number;
    payloadHash: string;
  }): Promise<boolean>;

  markCompleted(eventId: string): Promise<void>;
  releaseFailed(eventId: string): Promise<void>;
}

const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Constant-time hex digest equality check safe for Cloudflare Workers and Node.
 */
export function timingSafeEqualHex(expectedHex: string, candidateHex: string): boolean {
  const a = hexToBytes(expectedHex);
  const b = hexToBytes(candidateHex);
  if (!a || !b) return false;
  return timingSafeEqualBytes(a, b);
}

/**
 * Parses `Stripe-Signature: t=1492774577,v1=<hex>,v1=<rotated_hex>` headers.
 * Supports multiple `v1=` values for zero-downtime webhook signing secret rollovers,
 * while ignoring non-v1 schemes (e.g. legacy `v0=`).
 */
export function parseStripeSignatureHeader(
  header: string
): ParsedStripeSignature | null {
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) return null;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();

    if (key === "t") {
      if (timestamp !== null || !/^\d+$/.test(val)) return null;
      timestamp = Number.parseInt(val, 10);
    } else if (key === "v1") {
      if (!/^[0-9a-f]{64}$/i.test(val)) return null;
      signatures.push(val.toLowerCase());
    }
  }

  if (timestamp === null || !Number.isFinite(timestamp) || signatures.length === 0) {
    return null;
  }

  return { timestamp, signatures };
}

async function computeHmacSha256Hex(
  secret: string,
  payload: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Generates a valid `Stripe-Signature` header (`t=...,v1=...`) for local testing and Vitest specs.
 */
export async function signStripePayload(
  rawBody: string,
  secret: string,
  timestampSeconds: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const hex = await computeHmacSha256Hex(secret, `${timestampSeconds}.${rawBody}`);
  return `t=${timestampSeconds},v1=${hex}`;
}

/**
 * Verifies Stripe webhook authenticity and timestamp freshness using Web Crypto HMAC-SHA256.
 * Signed payload format per Stripe spec: `${timestamp}.${rawBody}`.
 */
export async function verifyStripeWebhook(
  options: VerifyStripeWebhookOptions
): Promise<VerifyStripeWebhookResult> {
  if (!options.secret) {
    return { valid: false, reason: "MISSING_SECRET" };
  }
  if (!options.signatureHeader) {
    return { valid: false, reason: "MISSING_SIGNATURE_HEADER" };
  }

  const parsed = parseStripeSignatureHeader(options.signatureHeader);
  if (!parsed) {
    return { valid: false, reason: "MALFORMED_SIGNATURE_HEADER" };
  }

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxAge = options.maxAgeSeconds ?? 300;
  const maxFutureSkew = options.maxFutureSkewSeconds ?? 60;

  if (now - parsed.timestamp > maxAge) {
    return {
      valid: false,
      reason: "TIMESTAMP_EXPIRED",
      timestamp: parsed.timestamp,
    };
  }
  if (parsed.timestamp - now > maxFutureSkew) {
    return {
      valid: false,
      reason: "TIMESTAMP_IN_FUTURE",
      timestamp: parsed.timestamp,
    };
  }

  const expectedHex = await computeHmacSha256Hex(
    options.secret,
    `${parsed.timestamp}.${options.rawBody}`
  );

  let matched = false;
  for (const candidateHex of parsed.signatures) {
    if (timingSafeEqualHex(expectedHex, candidateHex)) {
      matched = true;
    }
  }

  if (!matched) {
    return {
      valid: false,
      reason: "SIGNATURE_MISMATCH",
      timestamp: parsed.timestamp,
    };
  }

  return { valid: true, timestamp: parsed.timestamp };
}

/**
 * D1-backed idempotency store using `INSERT OR IGNORE` on `stripe_webhook_events`.
 */
export class D1StripeEventStore implements StripeEventStore {
  constructor(private readonly db: D1Database) {}

  async claimEvent(record: {
    eventId: string;
    eventType: string;
    tenantId: string | null;
    createdUnix: number;
    payloadHash: string;
  }): Promise<boolean> {
    const occurredAt = new Date(record.createdUnix * 1000).toISOString();
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO stripe_webhook_events
         (event_id, event_type, tenant_id, occurred_at, payload_hash, status)
         VALUES (?1, ?2, ?3, ?4, ?5, 'processing')`
      )
      .bind(
        record.eventId,
        record.eventType,
        record.tenantId,
        occurredAt,
        record.payloadHash
      )
      .run();

    return (result.meta?.changes ?? 0) > 0;
  }

  async markCompleted(eventId: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE stripe_webhook_events
         SET status = 'processed', processed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE event_id = ?1`
      )
      .bind(eventId)
      .run();
  }

  async releaseFailed(eventId: string): Promise<void> {
    await this.db
      .prepare(
        `DELETE FROM stripe_webhook_events
         WHERE event_id = ?1 AND status = 'processing'`
      )
      .bind(eventId)
      .run();
  }
}

/**
 * In-memory idempotency store for unit tests and local development without D1.
 */
export class InMemoryStripeEventStore implements StripeEventStore {
  private readonly records = new Map<
    string,
    { status: "processing" | "processed"; eventType: string; payloadHash: string }
  >();

  async claimEvent(record: {
    eventId: string;
    eventType: string;
    tenantId: string | null;
    createdUnix: number;
    payloadHash: string;
  }): Promise<boolean> {
    if (this.records.has(record.eventId)) return false;
    this.records.set(record.eventId, {
      status: "processing",
      eventType: record.eventType,
      payloadHash: record.payloadHash,
    });
    return true;
  }

  async markCompleted(eventId: string): Promise<void> {
    const existing = this.records.get(eventId);
    if (existing) {
      existing.status = "processed";
    }
  }

  async releaseFailed(eventId: string): Promise<void> {
    const existing = this.records.get(eventId);
    if (existing?.status === "processing") {
      this.records.delete(eventId);
    }
  }
}

export interface ProcessStripeResult {
  status: "processed" | "duplicate";
  eventId: string;
  eventType: string;
}

function extractStripeTenantId(obj: unknown): string | null {
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  if (rec.metadata && typeof rec.metadata === "object") {
    const metaTenant = (rec.metadata as Record<string, unknown>).tenant_id;
    if (typeof metaTenant === "string" && metaTenant.trim()) {
      return metaTenant.trim();
    }
  }
  if (
    typeof rec.client_reference_id === "string" &&
    rec.client_reference_id.trim()
  ) {
    return rec.client_reference_id.trim();
  }
  return null;
}

/**
 * Runs a Stripe webhook handler at-most-once per `event.id`.
 * If the handler throws, the claim is released so Stripe's retry succeeds cleanly.
 */
export async function processStripeWebhookIdempotent<
  TObject = Record<string, unknown>,
>(
  store: StripeEventStore,
  rawBody: string,
  event: StripeWebhookEvent<TObject>,
  handler: (event: StripeWebhookEvent<TObject>) => Promise<void>
): Promise<ProcessStripeResult> {
  const payloadHash = await sha256Hex(rawBody);
  const tenantId = extractStripeTenantId(event.data?.object);

  const claimed = await store.claimEvent({
    eventId: event.id,
    eventType: event.type,
    tenantId,
    createdUnix: event.created,
    payloadHash,
  });

  if (!claimed) {
    return {
      status: "duplicate",
      eventId: event.id,
      eventType: event.type,
    };
  }

  try {
    await handler(event);
    await store.markCompleted(event.id);
    return {
      status: "processed",
      eventId: event.id,
      eventType: event.type,
    };
  } catch (err) {
    await store.releaseFailed(event.id);
    throw err;
  }
}
