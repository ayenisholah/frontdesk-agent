// Integration: database constraints behind deposits (ADR 0020).
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/index";
import { agentFixture } from "./agent-fixture";
import { baseUrl, useTestDatabase } from "./test-db";

describe.skipIf(!baseUrl)("payments schema", () => {
  const database = useTestDatabase();
  let db: Db;
  let session = 0;
  beforeAll(() => {
    db = database.db();
  });

  async function booking() {
    const { scope, config } = await agentFixture(db);
    const service = await db.service.findFirstOrThrow({
      where: { businessId: scope.businessId, key: config.services[0]!.id },
    });
    const row = await db.booking.create({
      data: {
        businessId: scope.businessId,
        customerId: scope.customerId,
        serviceId: service.id,
        startsAt: new Date("2031-03-03T10:00:00Z"),
        endsAt: new Date("2031-03-03T11:00:00Z"),
        priceCents: service.priceCents,
        depositCents: service.depositCents,
      },
    });
    return { businessId: scope.businessId, bookingId: row.id, amountCents: row.depositCents };
  }
  const payment = (b: Awaited<ReturnType<typeof booking>>, status?: "expired" | "paid_late") =>
    db.payment.create({
      data: { ...b, currency: "USD", stripeSessionId: `cs_test_${++session}`, status },
    });

  it("allows one open Checkout session per booking, and more once it closes", async () => {
    const b = await booking();
    await payment(b);
    await expect(payment(b)).rejects.toThrow();
    await db.payment.updateMany({ where: { bookingId: b.bookingId }, data: { status: "expired" } });
    await payment(b);
    await payment(b, "paid_late");
    expect(await db.payment.count({ where: { bookingId: b.bookingId } })).toBe(3);
  });

  it("requires a real business on every payment", async () => {
    const b = await booking();
    await expect(
      payment({ ...b, businessId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toThrow();
  });

  it("stores each Stripe event once and only in a known state", async () => {
    const event = {
      stripeEventId: "evt_1",
      type: "checkout.session.completed",
      providerCreatedAt: new Date(),
    };
    await db.paymentEvent.create({ data: event });
    await expect(db.paymentEvent.create({ data: event })).rejects.toThrow();
    await expect(
      db.paymentEvent.create({ data: { ...event, stripeEventId: "evt_2", state: "confirmed" } }),
    ).rejects.toThrow();
  });
});
