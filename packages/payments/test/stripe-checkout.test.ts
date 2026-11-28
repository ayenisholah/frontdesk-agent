import { describe, expect, it } from "vitest";
import {
  createFakePaymentProvider,
  createStripeProvider,
  type StripeCheckoutApi,
} from "../src/index";

const request = {
  businessId: "11111111-1111-4111-8111-111111111111",
  bookingId: "22222222-2222-4222-8222-222222222222",
  holdId: "33333333-3333-4333-8333-333333333333",
  attemptId: "44444444-4444-4444-8444-444444444444",
  amountCents: 2500,
  currency: "USD",
  description: "Deposit: Bath and brush",
  successUrl: "https://wa.me/15550009999",
  expiresAt: new Date("2031-03-03T10:30:00Z"),
};

function api(overrides: Partial<StripeCheckoutApi> = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const sessions: StripeCheckoutApi = {
    create: async (...args) => {
      calls.push({ method: "create", args });
      return { id: "cs_test_1", url: "https://checkout.stripe.test/c/cs_test_1" };
    },
    expire: async (...args) => {
      calls.push({ method: "expire", args });
      return { id: "cs_test_1", status: "expired" };
    },
    retrieve: async (...args) => {
      calls.push({ method: "retrieve", args });
      return { id: "cs_test_1", status: "complete" };
    },
    ...overrides,
  };
  return { sessions, calls };
}

describe("createStripeProvider", () => {
  it("creates a deposit session from the request only, keyed to the booking", async () => {
    const { sessions, calls } = api();
    const provider = createStripeProvider(sessions, {
      integrationIdentifier: "frontdesk-deposit-abcdefgh",
    });
    expect(await provider.createCheckout(request)).toEqual({
      sessionId: "cs_test_1",
      url: "https://checkout.stripe.test/c/cs_test_1",
    });
    const [params, options] = calls[0]!.args as [Record<string, unknown>, Record<string, unknown>];
    expect(params).toEqual({
      mode: "payment",
      client_reference_id: request.bookingId,
      expires_at: Date.parse("2031-03-03T10:30:00Z") / 1000,
      success_url: request.successUrl,
      integration_identifier: "frontdesk-deposit-abcdefgh",
      metadata: {
        businessId: request.businessId,
        bookingId: request.bookingId,
        holdId: request.holdId,
      },
      payment_intent_data: {
        metadata: { businessId: request.businessId, bookingId: request.bookingId },
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: 2500,
            product_data: { name: "Deposit: Bath and brush" },
          },
        },
      ],
    });
    expect(params).not.toHaveProperty("payment_method_types");
    expect(options).toEqual({ idempotencyKey: `deposit-${request.attemptId}` });
  });

  it("refuses amounts and responses that can't be a valid deposit", async () => {
    const provider = createStripeProvider(api().sessions, { integrationIdentifier: "x-abcdefgh" });
    for (const amountCents of [0, -1, 1.5])
      await expect(provider.createCheckout({ ...request, amountCents })).rejects.toThrow(
        "Invalid deposit checkout",
      );
    const noUrl = createStripeProvider(
      api({ create: async () => ({ id: "cs_test_1", url: null }) }).sessions,
      {
        integrationIdentifier: "x-abcdefgh",
      },
    );
    await expect(noUrl.createCheckout(request)).rejects.toThrow("Stripe returned no checkout URL");
  });

  it("expires open sessions and reports sessions that already closed", async () => {
    const { sessions, calls } = api();
    const provider = createStripeProvider(sessions, { integrationIdentifier: "x-abcdefgh" });
    expect(await provider.expireCheckout("cs_test_1")).toBe("expired");
    expect(calls.map((c) => c.method)).toEqual(["expire"]);
    const closed = api({
      expire: async () => {
        throw Object.assign(new Error("closed"), { type: "StripeInvalidRequestError" });
      },
    });
    const late = createStripeProvider(closed.sessions, { integrationIdentifier: "x-abcdefgh" });
    expect(await late.expireCheckout("cs_test_1")).toBe("not_open");
    const outage = api({
      expire: async () => {
        throw new Error("network");
      },
    });
    await expect(
      createStripeProvider(outage.sessions, { integrationIdentifier: "x-abcdefgh" }).expireCheckout(
        "cs_test_1",
      ),
    ).rejects.toThrow("network");
    const stillOpen = api({
      expire: async () => {
        throw Object.assign(new Error("closed"), { type: "StripeInvalidRequestError" });
      },
      retrieve: async () => ({ id: "cs_test_1", status: "open" }),
    });
    await expect(
      createStripeProvider(stillOpen.sessions, {
        integrationIdentifier: "x-abcdefgh",
      }).expireCheckout("cs_test_1"),
    ).rejects.toThrow("Checkout session could not be expired");
  });
});

describe("createFakePaymentProvider", () => {
  it("behaves like Stripe idempotency: same attempt replays, new attempt opens a new session", async () => {
    const fake = createFakePaymentProvider();
    const first = await fake.createCheckout(request);
    expect(await fake.createCheckout(request)).toEqual(first);
    await expect(fake.createCheckout({ ...request, amountCents: 100 })).rejects.toThrow(
      "Idempotency key reused with different parameters",
    );
    expect(fake.checkouts).toEqual([request]);
    expect(await fake.expireCheckout(first.sessionId)).toBe("expired");
    expect(await fake.expireCheckout(first.sessionId)).toBe("not_open");
    expect(await fake.expireCheckout("cs_unknown")).toBe("not_open");
    const retry = { ...request, attemptId: "55555555-5555-4555-8555-555555555555" };
    expect((await fake.createCheckout(retry)).sessionId).not.toBe(first.sessionId);
  });
});
