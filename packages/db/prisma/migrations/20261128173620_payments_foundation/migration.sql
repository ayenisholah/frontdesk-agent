-- Payments foundation (ADR 0020). Additive only; the previous release never reads these columns.

ALTER TYPE "PaymentStatus" ADD VALUE 'paid_late';

-- Tenant scope for payments, backfilled from the booking before it becomes required.
ALTER TABLE "Payment" ADD COLUMN "businessId" UUID;
UPDATE "Payment" p SET "businessId" = b."businessId" FROM "Booking" b WHERE b."id" = p."bookingId";
ALTER TABLE "Payment" ALTER COLUMN "businessId" SET NOT NULL;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
DROP INDEX "Payment_bookingId_idx";
CREATE INDEX "Payment_businessId_bookingId_idx" ON "Payment"("businessId", "bookingId");
-- At most one open Checkout session per booking.
CREATE UNIQUE INDEX "Payment_one_pending_per_booking" ON "Payment"("bookingId") WHERE "status" = 'pending';

CREATE TABLE "PaymentEvent" (
    "stripeEventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "sessionId" TEXT,
    "paymentStatus" TEXT,
    "businessId" UUID,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMPTZ,
    "nextAttemptAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ,
    "reason" TEXT,
    "providerCreatedAt" TIMESTAMPTZ NOT NULL,
    "receivedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("stripeEventId"),
    CONSTRAINT "PaymentEvent_state_check" CHECK ("state" IN ('pending', 'done', 'ignored', 'failed'))
);
CREATE INDEX "PaymentEvent_state_nextAttemptAt_idx" ON "PaymentEvent"("state", "nextAttemptAt");
CREATE INDEX "PaymentEvent_sessionId_idx" ON "PaymentEvent"("sessionId");
