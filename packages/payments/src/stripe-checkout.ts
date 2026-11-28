import { z } from "zod";
import type { CheckoutSession, DepositCheckout, PaymentProvider } from "./provider";

/** The slice of `stripe.checkout.sessions` this adapter uses, so tests need no network. */
export interface StripeCheckoutApi {
  create(
    params: Record<string, unknown>,
    options: { idempotencyKey: string },
  ): Promise<{ id: string; url: string | null }>;
  expire(id: string): Promise<{ id: string; status: string | null }>;
  retrieve(id: string): Promise<{ id: string; status: string | null }>;
}

const request = z.object({
  businessId: z.uuid(),
  bookingId: z.uuid(),
  holdId: z.uuid(),
  attemptId: z.uuid(),
  amountCents: z.int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  description: z.string().min(1).max(250),
  successUrl: z.url({ protocol: /^https$/ }),
  expiresAt: z.date(),
});

export function createStripeProvider(
  sessions: StripeCheckoutApi,
  options: { integrationIdentifier: string },
): PaymentProvider {
  return {
    async createCheckout(input: DepositCheckout): Promise<CheckoutSession> {
      const parsed = request.safeParse(input);
      if (!parsed.success) throw new Error("Invalid deposit checkout");
      const r = parsed.data;
      const ids = { businessId: r.businessId, bookingId: r.bookingId };
      const session = await sessions.create(
        {
          mode: "payment",
          client_reference_id: r.bookingId,
          expires_at: Math.floor(r.expiresAt.getTime() / 1000),
          success_url: r.successUrl,
          integration_identifier: options.integrationIdentifier,
          metadata: { ...ids, holdId: r.holdId },
          payment_intent_data: { metadata: ids },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: r.currency.toLowerCase(),
                unit_amount: r.amountCents,
                product_data: { name: r.description },
              },
            },
          ],
        },
        // Stripe replays the same session for the same key (24 hours) and rejects changed parameters.
        { idempotencyKey: `deposit-${r.attemptId}` },
      );
      if (!session.url) throw new Error("Stripe returned no checkout URL");
      return { sessionId: session.id, url: session.url };
    },
    async expireCheckout(sessionId) {
      try {
        await sessions.expire(sessionId);
        return "expired";
      } catch (error) {
        if ((error as { type?: unknown }).type !== "StripeInvalidRequestError") throw error;
        // Stripe refuses to expire a session that isn't open; anything else is a real failure.
        const session = await sessions.retrieve(sessionId);
        if (session.status === "open")
          throw new Error("Checkout session could not be expired", { cause: error });
        return "not_open";
      }
    },
  };
}
