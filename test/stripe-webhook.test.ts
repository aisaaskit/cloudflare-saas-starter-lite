import { describe, expect, it, vi } from "vitest";
import {
  InMemoryStripeEventStore,
  parseStripeSignatureHeader,
  processStripeWebhookIdempotent,
  signStripePayload,
  timingSafeEqualHex,
  verifyStripeWebhook,
  type StripeWebhookEvent,
} from "../src/billing/stripe-webhook.js";
import { createApp } from "../src/index.js";

const TEST_SECRET = "whsec_test_unit_secret_only_1234567890";
const FIXED_NOW = 1_760_000_000;

function sampleStripeEvent(eventId = "evt_1QTestStripe123"): StripeWebhookEvent {
  return {
    id: eventId,
    type: "checkout.session.completed",
    created: FIXED_NOW - 5,
    livemode: false,
    data: {
      object: {
        id: "cs_test_123",
        payment_status: "paid",
        metadata: { tenant_id: "acme" },
      },
    },
  };
}

describe("Stripe Webhook HMAC-SHA256 verification & idempotency", () => {
  it("accepts a valid Stripe-Signature (t=...,v1=...) within replay window", async () => {
    const rawBody = JSON.stringify(sampleStripeEvent());
    const sig = await signStripePayload(rawBody, TEST_SECRET, FIXED_NOW - 12);

    const result = await verifyStripeWebhook({
      rawBody,
      signatureHeader: sig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });

    expect(result).toEqual({ valid: true, timestamp: FIXED_NOW - 12 });
  });

  it("supports multiple v1 signatures during signing secret rotation and ignores v0", async () => {
    const rawBody = JSON.stringify(sampleStripeEvent());
    const validSig = await signStripePayload(rawBody, TEST_SECRET, FIXED_NOW);
    const validV1 = validSig.split(",v1=")[1];
    const rotatedHeader = `t=${FIXED_NOW},v1=${"b".repeat(64)},v1=${validV1},v0=${"c".repeat(64)}`;

    const parsed = parseStripeSignatureHeader(rotatedHeader);
    expect(parsed).toEqual({
      timestamp: FIXED_NOW,
      signatures: ["b".repeat(64), validV1],
    });

    const result = await verifyStripeWebhook({
      rawBody,
      signatureHeader: rotatedHeader,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });

    expect(result.valid).toBe(true);
    expect(result.timestamp).toBe(FIXED_NOW);
  });

  it("rejects tampered payloads, wrong secrets, missing secrets/headers, and malformed headers", async () => {
    const rawBody = JSON.stringify(sampleStripeEvent());
    const sig = await signStripePayload(rawBody, TEST_SECRET, FIXED_NOW);

    const missingSecret = await verifyStripeWebhook({
      rawBody,
      signatureHeader: sig,
      secret: "",
      nowSeconds: FIXED_NOW,
    });
    expect(missingSecret).toEqual({ valid: false, reason: "MISSING_SECRET" });

    const missingHeader = await verifyStripeWebhook({
      rawBody,
      signatureHeader: undefined,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });
    expect(missingHeader).toEqual({
      valid: false,
      reason: "MISSING_SIGNATURE_HEADER",
    });

    const tampered = await verifyStripeWebhook({
      rawBody: rawBody.replace("paid", "unpaid"),
      signatureHeader: sig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });
    expect(tampered.valid).toBe(false);
    expect(tampered.reason).toBe("SIGNATURE_MISMATCH");

    const wrongSecret = await verifyStripeWebhook({
      rawBody,
      signatureHeader: sig,
      secret: "whsec_wrong_secret",
      nowSeconds: FIXED_NOW,
    });
    expect(wrongSecret.valid).toBe(false);
    expect(wrongSecret.reason).toBe("SIGNATURE_MISMATCH");

    const malformed = await verifyStripeWebhook({
      rawBody,
      signatureHeader: "t=invalid,v1=xyz",
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
    });
    expect(malformed.valid).toBe(false);
    expect(malformed.reason).toBe("MALFORMED_SIGNATURE_HEADER");

    // Constant-time hex helper rejects non-hex and unequal lengths safely
    expect(timingSafeEqualHex("aa".repeat(32), "AA".repeat(32))).toBe(true);
    expect(timingSafeEqualHex("aa".repeat(32), "ab".repeat(32))).toBe(false);
    expect(timingSafeEqualHex("zz", "zz")).toBe(false);
    expect(timingSafeEqualHex("abcd", "ab")).toBe(false);
  });

  it("rejects expired replay timestamps and excessive future clock skew", async () => {
    const rawBody = JSON.stringify(sampleStripeEvent());

    const expiredSig = await signStripePayload(
      rawBody,
      TEST_SECRET,
      FIXED_NOW - 301
    );
    const expired = await verifyStripeWebhook({
      rawBody,
      signatureHeader: expiredSig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
      maxAgeSeconds: 300,
    });
    expect(expired.valid).toBe(false);
    expect(expired.reason).toBe("TIMESTAMP_EXPIRED");

    const futureSig = await signStripePayload(
      rawBody,
      TEST_SECRET,
      FIXED_NOW + 61
    );
    const future = await verifyStripeWebhook({
      rawBody,
      signatureHeader: futureSig,
      secret: TEST_SECRET,
      nowSeconds: FIXED_NOW,
      maxFutureSkewSeconds: 60,
    });
    expect(future.valid).toBe(false);
    expect(future.reason).toBe("TIMESTAMP_IN_FUTURE");
  });

  it("processes Stripe events idempotently and releases claim on handler failure", async () => {
    const store = new InMemoryStripeEventStore();
    const evt = sampleStripeEvent("evt_stripe_idem_1");
    const rawBody = JSON.stringify(evt);
    const handler = vi.fn(async () => {});

    const first = await processStripeWebhookIdempotent(
      store,
      rawBody,
      evt,
      handler
    );
    const second = await processStripeWebhookIdempotent(
      store,
      rawBody,
      evt,
      handler
    );

    expect(first.status).toBe("processed");
    expect(second.status).toBe("duplicate");
    expect(handler).toHaveBeenCalledTimes(1);

    const retryEvt = sampleStripeEvent("evt_stripe_retry_2");
    const retryRaw = JSON.stringify(retryEvt);
    let attempts = 0;

    await expect(
      processStripeWebhookIdempotent(store, retryRaw, retryEvt, async () => {
        attempts += 1;
        throw new Error("transient D1 timeout");
      })
    ).rejects.toThrow("transient D1 timeout");

    const recovered = await processStripeWebhookIdempotent(
      store,
      retryRaw,
      retryEvt,
      async () => {
        attempts += 1;
      }
    );
    expect(recovered.status).toBe("processed");
    expect(attempts).toBe(2);
  });

  it("verifies and deduplicates end-to-end on POST /api/webhooks/stripe", async () => {
    const handled: string[] = [];
    const app = createApp({
      now: () => new Date(FIXED_NOW * 1000),
      onStripeEvent: async (evt) => {
        handled.push(evt.id);
      },
    });

    const evt = sampleStripeEvent("evt_stripe_e2e_42");
    const rawBody = JSON.stringify(evt);
    const sig = await signStripePayload(rawBody, TEST_SECRET, FIXED_NOW);

    // Invalid signature -> 401
    const badRes = await app.request(
      "https://example.com/api/webhooks/stripe",
      {
        method: "POST",
        headers: { "stripe-signature": `t=${FIXED_NOW},v1=${"0".repeat(64)}` },
        body: rawBody,
      },
      { STRIPE_WEBHOOK_SECRET: TEST_SECRET }
    );
    expect(badRes.status).toBe(401);

    // First valid delivery -> processed
    const okRes1 = await app.request(
      "https://example.com/api/webhooks/stripe",
      {
        method: "POST",
        headers: { "stripe-signature": sig },
        body: rawBody,
      },
      { STRIPE_WEBHOOK_SECRET: TEST_SECRET }
    );
    expect(okRes1.status).toBe(200);
    expect(await okRes1.json()).toMatchObject({
      status: "processed",
      eventId: "evt_stripe_e2e_42",
      eventType: "checkout.session.completed",
    });

    // Duplicate delivery -> duplicate without invoking side-effect twice
    const okRes2 = await app.request(
      "https://example.com/api/webhooks/stripe",
      {
        method: "POST",
        headers: { "stripe-signature": sig },
        body: rawBody,
      },
      { STRIPE_WEBHOOK_SECRET: TEST_SECRET }
    );
    expect(okRes2.status).toBe(200);
    expect(await okRes2.json()).toMatchObject({ status: "duplicate" });
    expect(handled).toEqual(["evt_stripe_e2e_42"]);
  });
});
