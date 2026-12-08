import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { consoleOutbox } from "../server/integrations/messaging";
import { errorHandler } from "../server/middleware";
import { expireStaleHolds, pollPendingPayments, settlePayment } from "../server/services/payments";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type {
  AuthResponse,
  BookingDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  GuestBookingDTO,
  LocationConnectionsDTO,
  TicketCheckDTO,
  TripDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { lastSmsCode, startTestServer, type TestClient } from "./helpers/http";

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let operator: TestClient;
let route: CompanyRouteDTO;
const tomorrow = addDays(kigaliDate(), 1);

type ErrorBody = { error: { code: string; details?: Record<string, unknown> } };

let numbers = 0;
const newPhone = (ending = "") => {
  numbers += 1;
  return `+25078${String(8_000_000 + numbers).slice(0, 7 - ending.length)}${ending}`;
};

let keys = 0;
const key = () => `test-key-${++keys}-${Date.now()}`;

/** A bus of `seats` seats and an express trip tomorrow at `time` on the test route. */
async function trip(time: string, seats = 29): Promise<CompanyTripDTO> {
  numbers += 1;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: `RAB ${String(100 + numbers).slice(-3)} A`,
    totalSeats: seats,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Paul Driver",
    phone: newPhone(),
    licenseNumber: `DL-${numbers}`,
  });
  const res = await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
    routeId: route.id,
    busId: bus.body.id,
    driverId: driver.body.id,
    departureAt: kigaliDateTime(tomorrow, time).toISOString(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

/** A confirmed passenger, signed in. */
async function passenger(): Promise<{ client: TestClient; phone: string }> {
  const client = api.client();
  const phone = newPhone();
  await client.request("POST", "/auth/register", { name: "Aline Uwase", phone, password: PASSWORD });
  const res = await client.request<AuthResponse>("POST", "/auth/verify", { phone, code: lastSmsCode(phone) });
  client.token = res.body.accessToken;
  return { client, phone };
}

async function book(client: TestClient, body: Record<string, unknown>, idempotencyKey = key()) {
  const headers = { "x-idempotency-key": idempotencyKey };
  return client.request<BookingDTO & ErrorBody>("POST", "/bookings", body, headers);
}

/** Waits up to 5 seconds for something done in the background (SMS are sent after the response). */
async function eventually<T>(check: () => T | null): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = check();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Timed out waiting");
}

/** Waits for the mock Mobile Money answer to settle the booking. */
async function settled(client: TestClient, id: string): Promise<BookingDTO> {
  for (let i = 0; i < 100; i++) {
    const res = await client.request<BookingDTO>("GET", `/bookings/${id}`);
    if (res.body.status !== "pending_payment") return res.body;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Booking was not settled");
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("boss@fika.test");
  const admin = api.client();
  await signIn(admin, "admin", "boss@fika.test");
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  await admin.request("POST", "/admin/companies", {
    name: "Horizon Express",
    registrationNumber: "RDB-BOOK-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000300",
    admin: { name: "Ops", email: "ops@horizon.test", password: PASSWORD },
  });
  operator = api.client();
  await signIn(operator, "staff", "ops@horizon.test");
  route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("journeys", () => {
  it("lists the pairs of stops with a RURA fare, so From and To only offer real journeys", async () => {
    const client = api.client();
    const has = (pairs: [string, string][], a: string, b: string) =>
      pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    const before = await client.request<LocationConnectionsDTO>("GET", "/locations/connections");
    assert.equal(before.status, 200);
    assert.ok(has(before.body.pairs, places.kigali, places.musanze));
    assert.ok(!has(before.body.pairs, places.kigali, places.base), "no fare, no journey");

    const admin = api.client();
    await signIn(admin, "admin", "boss@fika.test");
    await admin.request("PUT", "/admin/fare-caps", {
      originId: places.base,
      destinationId: places.kigali,
      capRwf: 2158,
    });
    const after = await client.request<LocationConnectionsDTO>("GET", "/locations/connections");
    assert.ok(has(after.body.pairs, places.kigali, places.base), "a new fare opens the journey at once");
  });
});

describe("search", () => {
  it("finds tomorrow's trips with their free seats, plate and company (SRS 4.1)", async () => {
    const t = await trip("06:00");
    const res = await api
      .client()
      .request<TripDTO[]>("GET", `/trips/search?from=${places.kigali}&to=${places.musanze}&date=${tomorrow}`);
    const found = res.body.find((x) => x.id === t.id);
    assert.ok(found);
    assert.equal(found.company.name, "Horizon Express");
    assert.equal(found.seatsAvailable, 29);
    assert.equal(found.priceRwf, 2000);
    assert.match(found.plateNumber, /^RAB \d{3} A$/);
    const reverse = await api
      .client()
      .request<TripDTO[]>("GET", `/trips/search?from=${places.musanze}&to=${places.kigali}`);
    assert.deepEqual(reverse.body, []);
  });

  it("lists the travel dates with trips, earliest to latest, for the date filter", async () => {
    await trip("05:00");
    const dates = await api
      .client()
      .request<string[]>("GET", `/trips/dates?from=${places.kigali}&to=${places.musanze}`);
    assert.equal(dates.status, 200);
    assert.ok(dates.body.includes(tomorrow));
    assert.deepEqual(dates.body, [...dates.body].sort(), "earliest first");
    assert.equal(new Set(dates.body).size, dates.body.length, "each date once");
    const none = await api
      .client()
      .request<string[]>("GET", `/trips/dates?from=${places.musanze}&to=${places.kigali}`);
    assert.deepEqual(none.body, []);
    assert.equal((await api.client().request("GET", "/trips/dates?from=nope&to=nope")).status, 400);
  });
});

describe("several travellers", () => {
  it("puts each traveller's name on their own ticket", async () => {
    const { client, phone } = await passenger();
    const t = await trip("08:30");
    const res = await book(client, {
      tripId: t.id,
      seats: 3,
      payerPhone: phone,
      passengerName: "Aline Uwase",
      passengerNames: ["Aline Uwase", "Eric Mugabo", ""],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const done = await settled(client, res.body.id);
    assert.equal(done.status, "confirmed");
    assert.deepEqual(
      [...done.tickets]
        .sort((a, b) => a.seatNumber.localeCompare(b.seatNumber))
        .map((x) => [x.seatNumber, x.passengerName]),
      [
        ["01", "Aline Uwase"],
        ["02", "Eric Mugabo"],
        ["03", "Aline Uwase"],
      ],
      "a traveller without a name carries the booker's",
    );
    // Another booking keeps its own travellers.
    const other = await book(client, {
      tripId: t.id,
      seats: 1,
      payerPhone: phone,
      passengerNames: ["Jean Habimana"],
    });
    const otherDone = await settled(client, other.body.id);
    assert.deepEqual(
      otherDone.tickets.map((x) => x.passengerName),
      ["Jean Habimana"],
    );
    assert.deepEqual(
      (await settled(client, res.body.id)).tickets.map((x) => x.passengerName).sort(),
      ["Aline Uwase", "Aline Uwase", "Eric Mugabo"],
      "the first booking is unchanged",
    );
  });

  it("refuses more names than seats", async () => {
    const { client, phone } = await passenger();
    const t = await trip("08:45");
    const res = await book(client, {
      tripId: t.id,
      seats: 1,
      payerPhone: phone,
      passengerNames: ["Aline Uwase", "Eric Mugabo"],
    });
    assert.equal(res.status, 400);
  });
});

describe("checkout and payment", () => {
  it("needs an idempotency key (SRS 3.3)", async () => {
    const { client, phone } = await passenger();
    const t = await trip("06:30");
    const res = await client.request<ErrorBody>("POST", "/bookings", { tripId: t.id, payerPhone: phone });
    assert.equal(res.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
  });

  it("holds the lowest free seats for 60 seconds, then confirms with tickets and SMS receipts", async () => {
    const { client, phone } = await passenger();
    const t = await trip("07:00");
    const res = await book(client, { tripId: t.id, seats: 2, payerPhone: phone });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.status, "pending_payment");
    assert.deepEqual(res.body.seats, ["01", "02"]);
    assert.equal(res.body.totalRwf, 4000);
    const hold = new Date(res.body.holdExpiresAt as string).getTime() - Date.now();
    assert.ok(hold > 50_000 && hold <= 60_000, `hold of ${hold} ms`);

    const done = await settled(client, res.body.id);
    assert.equal(done.status, "confirmed");
    assert.equal(done.payment?.status, "successful");
    assert.equal(done.tickets.length, 2);
    for (const ticket of done.tickets) {
      assert.match(ticket.ticketCode, /^FK-[0-9A-Z]{5}$/);
      assert.equal(ticket.ticketCode, `FK-${ticket.validationCode}`);
    }

    // SRS 7.2: one receipt per ticket with the agency fields; logged with the text encrypted.
    const receipts = await eventually(() => {
      const sent = consoleOutbox.filter((m) => m.to === phone && m.message.includes("Ticket ID:"));
      return sent.length === 2 ? sent : null;
    });
    assert.match(receipts[0].message, /Seat: 0[12] \| Plate: RAB/);
    assert.match(receipts[0].message, /Fare: 2,000 RWF/);
    const logged: { status: string; body_encrypted: string }[] = [];
    for (let i = 0; i < 100 && logged.filter((r) => r.status === "sent").length < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const { rows } = await db().query<{ status: string; body_encrypted: string }>(
        "select status, body_encrypted from sms_messages where booking_id = $1",
        [done.id],
      );
      logged.splice(0, logged.length, ...rows);
    }
    assert.equal(logged.length, 2);
    assert.ok(
      logged.every((r) => r.status === "sent" && !r.body_encrypted.includes(done.tickets[0].validationCode)),
    );

    const fee = await db().query<{ fee_rwf: number }>(
      "select f.fee_rwf from platform_fees f join payments p on p.id = f.payment_id where p.booking_id = $1",
      [done.id],
    );
    assert.equal(fee.rows[0].fee_rwf, 200, "5% of 4,000 RWF");

    const next = await book(client, { tripId: t.id, seats: 1, payerPhone: phone });
    assert.deepEqual(next.body.seats, ["03"], "the next checkout gets the lowest free seat");
  });

  it("returns the same booking when a checkout is retried with the same key", async () => {
    const { client, phone } = await passenger();
    const t = await trip("07:30");
    const k = key();
    const first = await book(client, { tripId: t.id, payerPhone: phone }, k);
    const again = await book(client, { tripId: t.id, payerPhone: phone }, k);
    assert.equal(again.body.id, first.body.id);
    const { rows } = await db().query<{ n: number }>(
      "select count(*)::int as n from bookings where trip_id = $1",
      [t.id],
    );
    assert.equal(rows[0].n, 1);
  });

  it("puts the seats back on sale when the payment fails", async () => {
    const { client } = await passenger();
    const t = await trip("08:00");
    const res = await book(client, { tripId: t.id, payerPhone: newPhone("0000") });
    const done = await settled(client, res.body.id);
    assert.equal(done.status, "expired");
    assert.equal(done.payment?.status, "failed");
    const seat = await db().query<{ status: string }>(
      "select status from trip_seats where trip_id = $1 and position = 1",
      [t.id],
    );
    assert.equal(seat.rows[0].status, "available");
  });

  it("refuses more seats than are free with 409 and leaves nothing held", async () => {
    const { client, phone } = await passenger();
    const t = await trip("08:30", 2);
    const full = await book(client, { tripId: t.id, seats: 3, payerPhone: phone });
    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, "TRIP_FULL");
    const held = await db().query("select 1 from trip_seats where trip_id = $1 and status <> 'available'", [
      t.id,
    ]);
    assert.equal(held.rowCount, 0, "the checkout was rolled back");
  });

  it("only shows a booking to the account that made it", async () => {
    const { client, phone } = await passenger();
    const t = await trip("09:00");
    const res = await book(client, { tripId: t.id, payerPhone: phone });
    const other = await passenger();
    assert.equal((await other.client.request("GET", `/bookings/${res.body.id}`)).status, 404);
  });

  it("masks the passenger's number and keeps the answer out of caches (SRS 8.3)", async () => {
    const { client, phone } = await passenger();
    const t = await trip("09:30");
    const res = await book(client, { tripId: t.id, payerPhone: phone });
    assert.equal(res.body.passengerPhone, `+250 ${phone.slice(4, 7)} ••• ${phone.slice(-3)}`);
    const read = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(read.body.passengerPhone, res.body.passengerPhone);
    assert.ok(!JSON.stringify(read.body).includes(phone.slice(4)), "the full number appears nowhere");
    assert.equal(read.headers.get("cache-control"), "no-store");
  });
});

describe("booking without an account", () => {
  type Guest = GuestBookingDTO & ErrorBody;
  const guestBook = (body: Record<string, unknown>, idempotencyKey = key()) =>
    api.client().request<Guest>("POST", "/bookings/guest", body, { "x-idempotency-key": idempotencyKey });

  async function followed(token: string): Promise<BookingDTO> {
    for (let i = 0; i < 100; i++) {
      const res = await api.client().request<BookingDTO>("GET", `/bookings/guest/${token}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      if (res.body.status !== "pending_payment") return res.body;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("Booking was not settled");
  }

  it("books with only a name and the number that pays, and sends the tickets by SMS", async () => {
    const phone = newPhone();
    const t = await trip("10:00");
    const res = await guestBook({ tripId: t.id, seats: 2, payerPhone: phone, passengerName: "Eric Guest" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.booking.status, "pending_payment");
    assert.equal(res.body.booking.channel, "web");
    assert.match(res.body.token, /^FKB1\./);

    const done = await followed(res.body.token);
    assert.equal(done.status, "confirmed");
    assert.equal(done.tickets.length, 2);
    await eventually(() => {
      const sent = consoleOutbox.filter((m) => m.to === phone && m.message.includes("Ticket ID:"));
      return sent.length === 2 ? sent : null;
    });

    const { rows } = await db().query<{ registration_channel: string; is_verified: boolean }>(
      "select registration_channel, is_verified from users where phone_number = $1",
      [phone],
    );
    assert.deepEqual(rows[0], { registration_channel: "web", is_verified: false });
  });

  it("opens a guest booking only with its link", async () => {
    const t = await trip("10:30");
    const res = await guestBook({ tripId: t.id, payerPhone: newPhone(), passengerName: "Eric Guest" });
    const id = res.body.booking.id;
    assert.equal((await api.client().request("GET", `/bookings/${id}`)).status, 401);
    const forged = `${res.body.token.slice(0, -4)}0000`;
    assert.equal((await api.client().request("GET", `/bookings/guest/${forged}`)).status, 404);
    assert.equal((await api.client().request("GET", `/bookings/guest/FKB1.${id}.x`)).status, 404);
  });

  it("ties a retried checkout to the number that pays", async () => {
    const t = await trip("11:00");
    const k = key();
    const phone = newPhone();
    const first = await guestBook({ tripId: t.id, payerPhone: phone }, k);
    const again = await guestBook({ tripId: t.id, payerPhone: phone }, k);
    assert.equal(again.body.booking.id, first.body.booking.id);
    const other = await guestBook({ tripId: t.id, payerPhone: newPhone() }, k);
    assert.equal(other.status, 409);
    assert.equal(other.body.error.code, "IDEMPOTENCY_KEY_REUSED");
  });

  it("shows the trips booked as a guest once the passenger registers with that number", async () => {
    const phone = newPhone();
    const t = await trip("11:30");
    const res = await guestBook({ tripId: t.id, payerPhone: phone, passengerName: "Eric Guest" });
    await followed(res.body.token);

    const client = api.client();
    await client.request("POST", "/auth/register", { name: "Eric Guest", phone, password: PASSWORD });
    const verified = await client.request<AuthResponse>("POST", "/auth/verify", {
      phone,
      code: lastSmsCode(phone),
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    client.token = verified.body.accessToken;
    const mine = await client.request<BookingDTO[]>("GET", "/bookings");
    assert.ok(mine.body.some((b) => b.id === res.body.booking.id));
  });
});

describe("the 60-second hold (SRS 4.2, 7.1)", () => {
  it("expires an unpaid hold, frees the seats and refunds a payment that comes later", async () => {
    const { client } = await passenger();
    const t = await trip("09:30");
    const payer = newPhone("9999");
    const res = await book(client, { tripId: t.id, payerPhone: payer });
    assert.equal(res.body.status, "pending_payment");

    // Sixty seconds pass without an answer.
    await db().query("update bookings set hold_expires_at = now() - interval '1 second' where id = $1", [
      res.body.id,
    ]);
    await db().query("update trip_seats set held_until = now() - interval '1 second' where booking_id = $1", [
      res.body.id,
    ]);
    assert.ok((await expireStaleHolds()) >= 1);
    const expired = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(expired.body.status, "expired");
    assert.equal(expired.body.payment?.status, "expired");

    // The seat is sold to someone else; then the first payment succeeds after all.
    const second = await passenger();
    const resold = await book(second.client, { tripId: t.id, payerPhone: second.phone });
    assert.deepEqual(resold.body.seats, ["01"]);
    const { rows } = await db().query<{ id: string }>("select id from payments where booking_id = $1", [
      res.body.id,
    ]);
    await settlePayment(rows[0].id, { status: "success" }, "test");
    await settlePayment(rows[0].id, { status: "success" }, "test");

    const late = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(late.body.status, "expired", "a late payment never takes the seat back");
    assert.equal(late.body.payment?.status, "refund_due");
    assert.equal(late.body.tickets.length, 0);
    const refunds = await db().query("select 1 from payment_refunds where payment_id = $1", [rows[0].id]);
    assert.equal(refunds.rowCount, 1, "a repeated callback flags one refund only");
    await eventually(
      () => consoleOutbox.find((m) => m.to === payer && m.message.includes("refunded")) ?? null,
    );
  });

  it("confirms a pending payment from the provider's callback", async () => {
    const { client } = await passenger();
    const t = await trip("10:00");
    const res = await book(client, { tripId: t.id, payerPhone: newPhone("9999") });
    // The provider calls back with the external ID it was given: the booking's id (SRS 7.1).
    const callback = await api
      .client()
      .request("POST", "/payments/callbacks/mtn", { externalId: res.body.id, status: "SUCCESSFUL" });
    assert.equal(callback.status, 200);
    const done = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(done.body.status, "confirmed");
    assert.equal(done.body.tickets.length, 1);
  });
});

describe("under a surge (SRS 8.1, 8.4)", () => {
  it("settles a simulated payment whose answer was lost, as live payments are asked again", async () => {
    const { client } = await passenger();
    const t = await trip("11:00");
    // A payer that never answers; then the answer "came" 30 seconds ago but wasn't recorded.
    const res = await book(client, { tripId: t.id, payerPhone: newPhone("9999") });
    await db().query(
      "update payments set phone_number = '+250788123456', created_at = now() - interval '30 seconds' where booking_id = $1",
      [res.body.id],
    );
    assert.ok((await pollPendingPayments()) >= 1);
    const done = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(done.body.status, "confirmed");
  });

  it("settles a payment when its screen asks, without waiting for the background jobs (Vercel)", async () => {
    const { client } = await passenger();
    const t = await trip("11:30");
    // The simulated answer was due but its timer never ran (a frozen function).
    const res = await book(client, { tripId: t.id, payerPhone: newPhone("9999") });
    await db().query(
      "update payments set phone_number = '+250788123457', created_at = now() - interval '10 seconds' where booking_id = $1",
      [res.body.id],
    );
    const done = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(done.body.status, "confirmed");
    assert.equal(done.body.tickets.length, 1);
  });

  it("releases a hold past its 60 seconds when the booking is read", async () => {
    const { client } = await passenger();
    const t = await trip("12:00");
    const res = await book(client, { tripId: t.id, payerPhone: newPhone("9999") });
    await db().query("update bookings set hold_expires_at = now() - interval '1 second' where id = $1", [
      res.body.id,
    ]);
    await db().query("update trip_seats set held_until = now() - interval '1 second' where booking_id = $1", [
      res.body.id,
    ]);
    const read = await client.request<BookingDTO>("GET", `/bookings/${res.body.id}`);
    assert.equal(read.body.status, "expired");
    const held = await db().query("select 1 from trip_seats where booking_id = $1 and status = 'held'", [
      res.body.id,
    ]);
    assert.equal(held.rowCount, 0, "the seat is back on sale");
  });

  it("answers 503 SERVICE_BUSY with Retry-After when no database connection frees up", () => {
    const headers: Record<string, string> = {};
    let status = 0;
    let body: unknown;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
      status(code: number) {
        status = code;
        return this;
      },
      json(b: unknown) {
        body = b;
        return this;
      },
    };
    const req = { originalUrl: "/api/v1/bookings", requestId: "test", locale: "en" };
    errorHandler(new Error("timeout exceeded when trying to connect"), req as never, res as never, () => {});
    assert.equal(status, 503);
    assert.equal(headers["Retry-After"], "3");
    assert.equal((body as { error: { code: string } }).error.code, "SERVICE_BUSY");
  });
});

describe("boarding verification (SRS 4.4)", () => {
  it("validates a ticket once and raises ALREADY REDEEMED after that", async () => {
    const { client, phone } = await passenger();
    const t = await trip("10:30");
    const res = await book(client, { tripId: t.id, payerPhone: phone });
    const done = await settled(client, res.body.id);
    const code = done.tickets[0].validationCode;

    await operator.request("POST", "/operator/staff", {
      name: "Grace Cashier",
      phone: "0788900100",
      stationId: places.kigali,
      password: PASSWORD,
    });
    const cashier = api.client();
    await signIn(cashier, "staff", "0788900100");

    const look = await cashier.request<TicketCheckDTO>("POST", "/tickets/check", { code });
    assert.equal(look.body.result, "valid");
    assert.equal(look.body.ticket?.seatNumber, done.tickets[0].seatNumber);
    const redeem = await cashier.request<TicketCheckDTO>("POST", "/tickets/check", {
      code: done.tickets[0].ticketCode,
      redeem: true,
    });
    assert.equal(redeem.body.redeemed, true);
    const again = await cashier.request<TicketCheckDTO>("POST", "/tickets/check", { code, redeem: true });
    assert.equal(again.body.result, "already_redeemed");
    const byQr = await cashier.request<TicketCheckDTO>("POST", "/tickets/check", {
      code: done.tickets[0].qrToken,
    });
    assert.equal(byQr.body.result, "already_redeemed");

    const unknown = await cashier.request<TicketCheckDTO>("POST", "/tickets/check", { code: "ZZZZZ" });
    assert.equal(unknown.body.result, "invalid");
    assert.equal(
      (await client.request("POST", "/tickets/check", { code })).status,
      403,
      "passengers can't check",
    );
  });
});
