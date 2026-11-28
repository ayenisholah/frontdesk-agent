import Stripe from "stripe";
import { z } from "zod";

/**
 * `unverified`: no valid signature, so reject (400). `unusable`: genuinely from Stripe but not a
 * shape we can use, so acknowledge (200) and drop, rather than having Stripe retry it for days.
 */
export type StripeVerification =
  | { status: "verified"; event: VerifiedPaymentEvent }
  | { status: "unverified" }
  | { status: "unusable" };

/** Identifiers from a verified Stripe event. Everything else in the payload is discarded. */
export type VerifiedPaymentEvent = {
  id: string;
  type: string;
  createdAt: Date;
  session: {
    id: string;
    paymentStatus: string;
    /** Untrusted until matched to a stored Payment in the same business. */
    businessId: string | undefined;
    bookingId: string | undefined;
  } | null;
};

const TOLERANCE_SECONDS = 300;
const optionalUuid = z
  .unknown()
  .transform((v) => (z.uuid().safeParse(v).success ? (v as string) : undefined));
const envelope = z.object({
  id: z.string().min(1).max(255),
  type: z.string().min(1).max(255),
  created: z.int().positive(),
  data: z.object({ object: z.unknown() }),
});
const session = z.object({
  id: z.string().min(1).max(255),
  payment_status: z.string().min(1).max(64),
  metadata: z
    .object({ businessId: optionalUuid, bookingId: optionalUuid })
    .nullable()
    .transform((m) => m ?? { businessId: undefined, bookingId: undefined }),
});

/**
 * Verifies the Stripe-Signature header over the raw body with the SDK, then keeps only the fields
 * the payments worker needs. Results never include provider error detail.
 */
export function verifyStripeEvent(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
  now: Date,
): StripeVerification {
  if (!signature) return { status: "unverified" };
  let event: unknown;
  try {
    event = Stripe.webhooks.constructEvent(
      rawBody,
      signature,
      secret,
      TOLERANCE_SECONDS,
      undefined,
      // The SDK compares this in milliseconds, despite its type docs.
      now.getTime(),
    );
  } catch {
    return { status: "unverified" };
  }
  const parsed = envelope.safeParse(event);
  if (!parsed.success) return { status: "unusable" };
  const { id, type, created, data } = parsed.data;
  const base = { id, type, createdAt: new Date(created * 1000) };
  if (!type.startsWith("checkout.session."))
    return { status: "verified", event: { ...base, session: null } };
  const object = session.safeParse(data.object);
  if (!object.success) return { status: "unusable" };
  const { metadata } = object.data;
  return {
    status: "verified",
    event: {
      ...base,
      session: {
        id: object.data.id,
        paymentStatus: object.data.payment_status,
        businessId: metadata.businessId,
        bookingId: metadata.bookingId,
      },
    },
  };
}
