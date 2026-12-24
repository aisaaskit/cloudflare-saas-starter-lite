import { describe, expect, it, vi } from "vitest";
import {
  InMemoryPaddleEventStore,
  processPaddleWebhookIdempotent,
  signPaddlePayload,
  verifyPaddleWebhook,
  type PaddleWebhookEvent,
} from "../src/billing/paddle-webhook.js";
import { createApp } from "../src/index.js";

const TEST_SECRET = "pdl_ntfset_test_unit_secret_only";
const FIXED_NOW = 1_760_000_000;

function sampleEvent(eventId = "evt_01h8test123"): PaddleWebhookEvent {
  return {
    event_id: eventId,
    event_type: "subscription.activated",
    occurred_at: "2026-10-09T12:00:00.000Z",
    data: {
      id: "sub_01h8test",
      status: "active",
      custom_data: { tenant_id: "acme" },
    },
  };
}

describe("Paddle Webhook HMAC-SHA256 verification & idempotency", () => {
  it("accepts a valid HMAC-SHA256 signature within replay window", async () => {
    const rawBody = JSON.stringify(sampleEvent());
    const sig = await signPaddlePayload(rawBody, TEST_SECRET, FIXED_NOW - 10);

    const result = await verifyPaddleWebhook({
      rawBody,
      signatureHeader: sig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });

    expect(result).toEqual({ valid: true, timestamp: FIXED_NOW - 10 });
  });

  it("supports multiple h1 signatures for secret rotation", async () => {
    const rawBody = JSON.stringify(sampleEvent());
    const validSig = await signPaddlePayload(rawBody, TEST_SECRET, FIXED_NOW);
    const validH1 = validSig.split("h1=")[1];
    const rotatedHeader = `ts=${FIXED_NOW};h1=${"a".repeat(64)};h1=${validH1}`;

    const result = await verifyPaddleWebhook({
      rawBody,
      signatureHeader: rotatedHeader,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });

    expect(result.valid).toBe(true);
  });

  it("rejects tampered payloads, wrong secrets, and malformed headers", async () => {
    const rawBody = JSON.stringify(sampleEvent());
    const sig = await signPaddlePayload(rawBody, TEST_SECRET, FIXED_NOW);

    const tampered = await verifyPaddleWebhook({
      rawBody: rawBody.replace("active", "canceled"),
      signatureHeader: sig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });
    expect(tampered.valid).toBe(false);
    expect(tampered.reason).toBe("SIGNATURE_MISMATCH");

    const wrongSecret = await verifyPaddleWebhook({
      rawBody,
      signatureHeader: sig,
      secret: "wrong_secret",
      nowSeconds: FIXED_NOW,
    });
    expect(wrongSecret.valid).toBe(false);
    expect(wrongSecret.reason).toBe("SIGNATURE_MISMATCH");

    const malformed = await verifyPaddleWebhook({
      rawBody,
      signatureHeader: "ts=notanumber;h1=short",
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.reason).toBe("MALFORMED_SIGNATURE_HEADER");
  });

  it("rejects expired timestamps and excessive future clock skew", async () => {
    const rawBody = JSON.stringify(sampleEvent());

    const expiredSig = await signPaddlePayload(
      rawBody,
      TEST_SECRET,
      FIXED_NOW - 301
    );
    const expired = await verifyPaddleWebhook({
      rawBody,
      signatureHeader: expiredSig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
      maxAgeSeconds: 300,
    });
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe("TIMESTAMP_EXPIRED");

    const futureSig = await signPaddlePayload(
      rawBody,
      TEST_SECRET,
      FIXED_NOW + 120
    );
    const future = await verifyPaddleWebhook({
      rawBody,
      signatureHeader: futureSig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
      maxFutureSkewSeconds: 60,
    });
    expect(future.valid).toBe(false);
    expect(future.reason).toBe("TIMESTAMP_IN_FUTURE");
  });

  it("processes events idempotently and releases claim on handler error", async () => {
    const store = new InMemoryPaddleEventStore();
    const evt = sampleEvent("evt_idempotent_1");
    const rawBody = JSON.stringify(evt);
    const handler = vi.fn(async () => {});

    const first = await processPaddleWebhookIdempotent(
      store,
      rawBody,
      evt,
      handler
    );
    const second = await processPaddleWebhookIdempotent(
      store,
      rawBody,
      evt,
      handler
    );

    expect(first.status).toBe("processed");
    expect(second.status).toBe("duplicate");
    expect(handler).toHaveBeenCalledTimes(1);

    // Retry after transient failure should succeed
    const failingEvt = sampleEvent("evt_retry_2");
    const failingRaw = JSON.stringify(failingEvt);
    let attempts = 0;

    await expect(
      processPaddleWebhookIdempotent(store, failingRaw, failingEvt, async () => {
        attempts += 1;
        throw new Error("transient DB error");
      })
    ).rejects.toThrow("transient DB error");

    const retried = await processPaddleWebhookIdempotent(
      store,
      failingRaw,
      failingEvt,
      async () => {
        attempts += 1;
      }
    );
    expect(retried.status).toBe("processed");
    expect(attempts).toBe(2);
  });

  it("verifies and deduplicates end-to-end on POST /api/webhooks/paddle", async () => {
    const handled: string[] = [];
    const app = createApp({
      now: () => new Date(FIXED_NOW * 1000),
      onPaddleEvent: async (evt) => {
        handled.push(evt.event_id);
      },
    });

    const evt = sampleEvent("evt_e2e_99");
    const rawBody = JSON.stringify(evt);
    const sig = await signPaddlePayload(rawBody, TEST_SECRET, FIXED_NOW);

    // Invalid signature -> 401
    const badRes = await app.request(
      "https://example.com/api/webhooks/paddle",
      {
        method: "POST",
        headers: { "paddle-signature": `ts=${FIXED_NOW};h1=${"0".repeat(64)}` },
        body: rawBody,
      },
      { PADDLE_WEBHOOK_SECRET: TEST_SECRET }
    );
    expect(badRes.status).toBe(401);

    // First valid call -> processed
    const okRes1 = await app.request(
      "https://example.com/api/webhooks/paddle",
      {
        method: "POST",
        headers: { "paddle-signature": sig },
        body: rawBody,
      },
      { PADDLE_WEBHOOK_SECRET: TEST_SECRET }
    );
    expect(okRes1.status).toBe(200);
    expect(await okRes1.json()).toMatchObject({ status: "processed" });

    // Second valid call with same event_id -> duplicate
    const okRes2 = await app.request(
      "https://example.com/api/webhooks/paddle",
      {
        method: "POST",
        headers: { "paddle-signature": sig },
        body: rawBody,
      },
      { PADDLE_WEBHOOK_SECRET: TEST_SECRET }
    );
    expect(okRes2.status).toBe(200);
    expect(await okRes2.json()).toMatchObject({ status: "duplicate" });
    expect(handled).toEqual(["evt_e2e_99"]);
  });
});
