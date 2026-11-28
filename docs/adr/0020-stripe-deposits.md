# 0020: Stripe Checkout deposits behind a payments port

**Status:** Accepted

## Context

M5 takes a deposit to confirm a booking (FR-PY-1..3). The amount must come from config (GR-1), and only a verified Stripe payment may confirm a booking (GR-3). Stripe retries webhooks and may deliver events more than once or out of order. Our hold lasts 15 minutes, but a Checkout session can't expire sooner than 30 minutes after creation. The repo is public, and customer and card data must stay out of our database and logs.

## Decision

- **Stripe-hosted Checkout** in `payment` mode, with one line item priced from the booking's copied `depositCents` and the config currency. Dynamic payment methods are used; `payment_method_types` is never passed. Session metadata carries `businessId`, `bookingId` and `holdId`. The idempotency key is a per-attempt id (the tool execution id). A replayed call reuses its session, and a new attempt after expiry opens a fresh one. A key tied only to the booking would replay the expired session for 24 hours, and Stripe rejects a reused key with changed parameters.
- **A `packages/payments` workspace** owns the `PaymentProvider` port (`createCheckout`, `expireCheckout`), the Stripe adapter, webhook verification and an in-memory fake. Only this package may import the Stripe SDK; a dependency-cruiser rule enforces that. The SDK is pinned to its bundled API version, and the adapter uses a restricted (`rk_`) key.
- **Verification** uses the SDK's `constructEvent` over the raw body with a 5-minute tolerance. The result is reduced to event id, type, created time, session id, payment status and metadata identifiers. Customer details and the raw payload are discarded. A bad signature is `unverified` (reject). A genuine event we can't use is `unusable` (acknowledge and drop), so Stripe doesn't retry it for days.
- **A durable `PaymentEvent` inbox**, keyed by Stripe event id, stores those identifiers once. The webhook only inserts and returns 200. A payments worker leases events, matches each one to a stored `Payment` in the same business, and is the only code that moves a booking to `confirmed`. It fulfils `checkout.session.completed` and `checkout.session.async_payment_succeeded` only when `payment_status` isn't `unpaid`.
- **Expiry is ours.** Sessions use Stripe's 30-minute minimum, and the hold-expiry job also expires a cancelled booking's open session. A payment that arrives after cancellation is recorded as `paid_late` and handed to the owner. Nothing is refunded automatically.
- **`Payment` gains `businessId`**, and a booking can have at most one `pending` payment (a partial unique index).

Rejected alternatives:
- **Confirming in the webhook request:** it couples Stripe's retry behaviour to our database transaction and the outbound message.
- **Payment Links:** they can't carry per-booking metadata or a deterministic idempotency key.
- **Hand-rolled signature verification:** the SDK is the maintained reference.
- **Automatic refunds of late payments:** money movement stays an owner decision for the pilot.

## Consequences

- The API needs only the webhook signing secret. The worker holds the restricted key.
- A customer can pay up to 15 minutes after the slot was released, so late payments need an owner workflow. The handoff covers this.
- Live acceptance needs a Stripe sandbox and the Stripe CLI to forward events. Until then, tests use signed test payloads and the fake provider.
- Follow-up work: the `create_deposit_link` tool, the webhook route, the payments worker with a GR-3 gate, and the hold-expiry job.
