import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { verifyStripeEvent } from "../src/index";

const secret = "whsec_test_fictional";
const now = new Date("2031-03-03T10:00:00Z");
const seconds = Math.floor(now.getTime() / 1000);
const businessId = "11111111-1111-4111-8111-111111111111";
const bookingId = "22222222-2222-4222-8222-222222222222";

function body(type: string, object: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: "evt_test_1",
    object: "event",
    type,
    created: seconds - 5,
    data: {
      object: {
        id: "cs_test_1",
        object: "checkout.session",
        payment_status: "paid",
        metadata: { businessId, bookingId },
        customer_details: { email: "pat@example.test", phone: "+15550001000" },
        ...object,
      },
    },
  });
}
function signed(payload: string, at = seconds, key = secret) {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret: key, timestamp: at });
}
function event(result: ReturnType<typeof verify>) {
  if (result.status !== "verified")
    throw new Error(`Expected a verified event, got ${result.status}`);
  return result.event;
}
const verify = (payload: string, header: string | undefined) =>
  verifyStripeEvent(Buffer.from(payload), header, secret, now);

describe("verifyStripeEvent", () => {
  it("returns only identifiers from a verified Checkout event, never customer details", () => {
    const payload = body("checkout.session.completed");
    const result = verify(payload, signed(payload));
    expect(result).toEqual({
      status: "verified",
      event: {
        id: "evt_test_1",
        type: "checkout.session.completed",
        createdAt: new Date((seconds - 5) * 1000),
        session: { id: "cs_test_1", paymentStatus: "paid", businessId, bookingId },
      },
    });
    expect(JSON.stringify(result)).not.toContain("pat@example.test");
  });

  it("rejects missing, forged, wrong-secret and stale signatures", () => {
    const payload = body("checkout.session.completed");
    const unverified = { status: "unverified" };
    expect(verify(payload, undefined)).toEqual(unverified);
    expect(verify(payload, "t=1,v1=00")).toEqual(unverified);
    expect(verify(payload, signed(payload, seconds, "whsec_other"))).toEqual(unverified);
    expect(verify(payload, signed(payload, seconds - 301))).toEqual(unverified);
    expect(verify(payload, signed(payload, seconds - 299)).status).toBe("verified");
    expect(verify(payload.replace("paid", "unpaid"), signed(payload))).toEqual(unverified);
  });

  it("keeps events Stripe may add while dropping untrusted metadata", () => {
    const other = body("charge.refunded", { object: "charge" });
    expect(verify(other, signed(other))).toMatchObject({
      status: "verified",
      event: { type: "charge.refunded", session: null },
    });
    const odd = body("checkout.session.expired", {
      payment_status: "unpaid",
      metadata: { businessId: "not-a-uuid", bookingId: 7 },
    });
    expect(event(verify(odd, signed(odd))).session).toEqual({
      id: "cs_test_1",
      paymentStatus: "unpaid",
      businessId: undefined,
      bookingId: undefined,
    });
    const bare = body("checkout.session.async_payment_failed", { metadata: null });
    expect(event(verify(bare, signed(bare))).session?.businessId).toBeUndefined();
  });

  it("marks a genuine but unusable body so the route can acknowledge it instead of retrying", () => {
    const payload = JSON.stringify({ hello: "world" });
    expect(verify(payload, signed(payload))).toEqual({ status: "unusable" });
    const session = body("checkout.session.completed", { id: 5 });
    expect(verify(session, signed(session))).toEqual({ status: "unusable" });
  });
});
