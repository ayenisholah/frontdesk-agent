import type { CheckoutSession, DepositCheckout, PaymentProvider } from "./provider";

/**
 * An in-memory provider for tests and the offline CLI; it never contacts Stripe. Like Stripe, it
 * replays a session for a repeated attempt and refuses a reused attempt with different parameters.
 */
export function createFakePaymentProvider() {
  const byAttempt = new Map<string, { request: string; session: CheckoutSession }>();
  const open = new Set<string>();
  const checkouts: DepositCheckout[] = [];
  const provider: PaymentProvider & { checkouts: DepositCheckout[] } = {
    checkouts,
    createCheckout(request) {
      const key = JSON.stringify(request);
      const existing = byAttempt.get(request.attemptId);
      if (existing && existing.request !== key)
        return Promise.reject(new Error("Idempotency key reused with different parameters"));
      if (existing) return Promise.resolve(existing.session);
      checkouts.push(request);
      const sessionId = `cs_fake_${checkouts.length}`;
      const session = { sessionId, url: `https://checkout.invalid/${sessionId}` };
      byAttempt.set(request.attemptId, { request: key, session });
      open.add(sessionId);
      return Promise.resolve(session);
    },
    expireCheckout(sessionId) {
      return Promise.resolve(open.delete(sessionId) ? "expired" : "not_open");
    },
  };
  return provider;
}
