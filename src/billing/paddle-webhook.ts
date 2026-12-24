/**
 * Zero-dependency Paddle Webhook HMAC-SHA256 verification and idempotent
 * processing using the standard Web Crypto API (Cloudflare Workers + Node 20+).
 *
 * Official spec: https://developer.paddle.com/webhooks/signature-verification
 */

export interface ParsedPaddleSignature {
  timestamp: number;
  signatures: string[];
}

export interface VerifyPaddleWebhookOptions {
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

export interface VerifyPaddleWebhookResult {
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

export interface PaddleWebhookEvent<TData = Record<string, unknown>> {
  event_id: string;
  event_type: string;
  occurred_at: string;
  notification_id?: string;
  data: TData;
}

export interface PaddleEventStore {
  /**
   * Atomically claims an event ID.
   * Returns `true` if newly claimed, `false` if this event_id was already recorded.
   */
  claimEvent(record: {
    eventId: string;
    eventType: string;
    tenantId: string | null;
    occurredAt: string;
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
 * Constant-time byte array equality check safe for Cloudflare Workers and Node.
 */
export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Parses `Paddle-Signature: ts=1671552777;h1=<hex>` headers.
 * Supports multiple `h1=` values for zero-downtime webhook secret rotation.
 */
export function parsePaddleSignatureHeader(
  header: string
): ParsedPaddleSignature | null {
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) return null;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();

    if (key === "ts") {
      if (!/^\d+$/.test(val)) return null;
      timestamp = Number.parseInt(val, 10);
    } else if (key === "h1") {
      if (!/^[0-9a-f]{64}$/i.test(val)) return null;
      signatures.push(val.toLowerCase());
    }
  }

  if (timestamp === null || !Number.isFinite(timestamp) || signatures.length === 0) {
    return null;
  }

  return { timestamp, signatures };
}

async function computeHmacSha256(
  secret: string,
  payload: string
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return new Uint8Array(sig);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Generates a valid `Paddle-Signature` header for local testing and integration tests.
 */
export async function signPaddlePayload(
  rawBody: string,
  secret: string,
  timestampSeconds: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const mac = await computeHmacSha256(secret, `${timestampSeconds}:${rawBody}`);
  return `ts=${timestampSeconds};h1=${bytesToHex(mac)}`;
}

/**
 * Verifies Paddle webhook authenticity and freshness using Web Crypto HMAC-SHA256.
 */
export async function verifyPaddleWebhook(
  options: VerifyPaddleWebhookOptions
): Promise<VerifyPaddleWebhookResult> {
  if (!options.secret) {
    return { valid: false, reason: "MISSING_SECRET" };
  }
  if (!options.signatureHeader) {
    return { valid: false, reason: "MISSING_SIGNATURE_HEADER" };
  }

  const parsed = parsePaddleSignatureHeader(options.signatureHeader);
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

  const expected = await computeHmacSha256(
    options.secret,
    `${parsed.timestamp}:${options.rawBody}`
  );

  let matched = false;
  for (const hexSig of parsed.signatures) {
    const candidate = hexToBytes(hexSig);
    if (candidate && timingSafeEqualBytes(expected, candidate)) {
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
 * D1-backed idempotency store using `INSERT OR IGNORE` on `paddle_webhook_events`.
 */
export class D1PaddleEventStore implements PaddleEventStore {
  constructor(private readonly db: D1Database) {}

  async claimEvent(record: {
    eventId: string;
    eventType: string;
    tenantId: string | null;
    occurredAt: string;
    payloadHash: string;
  }): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO paddle_webhook_events
         (event_id, event_type, tenant_id, occurred_at, payload_hash, status)
         VALUES (?1, ?2, ?3, ?4, ?5, 'processing')`
      )
      .bind(
        record.eventId,
        record.eventType,
        record.tenantId,
        record.occurredAt,
        record.payloadHash
      )
      .run();

    return (result.meta?.changes ?? 0) > 0;
  }

  async markCompleted(eventId: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE paddle_webhook_events
         SET status = 'processed', processed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE event_id = ?1`
      )
      .bind(eventId)
      .run();
  }

  async releaseFailed(eventId: string): Promise<void> {
    await this.db
      .prepare(
        `DELETE FROM paddle_webhook_events
         WHERE event_id = ?1 AND status = 'processing'`
      )
      .bind(eventId)
      .run();
  }
}

/**
 * In-memory idempotency store for unit tests and local development without D1.
 */
export class InMemoryPaddleEventStore implements PaddleEventStore {
  private readonly records = new Map<
    string,
    { status: "processing" | "processed"; eventType: string; payloadHash: string }
  >();

  async claimEvent(record: {
    eventId: string;
    eventType: string;
    tenantId: string | null;
    occurredAt: string;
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

export interface ProcessPaddleResult {
  status: "processed" | "duplicate";
  eventId: string;
  eventType: string;
}

/**
 * Runs a Paddle webhook handler at-most-once per `event_id`.
 * If the handler throws, the claim is released so Paddle's retry succeeds cleanly.
 */
export async function processPaddleWebhookIdempotent<TData = Record<string, unknown>>(
  store: PaddleEventStore,
  rawBody: string,
  event: PaddleWebhookEvent<TData>,
  handler: (event: PaddleWebhookEvent<TData>) => Promise<void>
): Promise<ProcessPaddleResult> {
  const payloadHash = await sha256Hex(rawBody);
  const customData =
    event.data && typeof event.data === "object"
      ? (event.data as Record<string, unknown>).custom_data
      : undefined;
  const tenantId =
    customData &&
    typeof customData === "object" &&
    typeof (customData as Record<string, unknown>).tenant_id === "string"
      ? ((customData as Record<string, unknown>).tenant_id as string)
      : null;

  const claimed = await store.claimEvent({
    eventId: event.event_id,
    eventType: event.event_type,
    tenantId,
    occurredAt: event.occurred_at,
    payloadHash,
  });

  if (!claimed) {
    return {
      status: "duplicate",
      eventId: event.event_id,
      eventType: event.event_type,
    };
  }

  try {
    await handler(event);
    await store.markCompleted(event.event_id);
    return {
      status: "processed",
      eventId: event.event_id,
      eventType: event.event_type,
    };
  } catch (err) {
    await store.releaseFailed(event.event_id);
    throw err;
  }
}
