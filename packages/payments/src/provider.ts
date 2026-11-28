/** What a deposit checkout needs. Amount and currency come from the booking, never the model (GR-1). */
export type DepositCheckout = {
  businessId: string;
  bookingId: string;
  holdId: string;
  /**
   * Stable for one attempt (the tool execution id), new for a later attempt. It is the Stripe
   * idempotency key, so a replayed call reuses its session and a new attempt opens a fresh one.
   */
  attemptId: string;
  amountCents: number;
  currency: string;
  /** The line item name customers see: the service, never customer details. */
  description: string;
  successUrl: string;
  expiresAt: Date;
};
export type CheckoutSession = { sessionId: string; url: string };

/** The payment provider port. Adapters never confirm bookings; only the payments worker does (GR-3). */
export interface PaymentProvider {
  createCheckout(request: DepositCheckout): Promise<CheckoutSession>;
  /** `not_open` when the session already completed or expired. */
  expireCheckout(sessionId: string): Promise<"expired" | "not_open">;
}
