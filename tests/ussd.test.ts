import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { consoleOutbox } from "../server/integrations/messaging";
import { gsmLength, isGsm, listPage, MAX_NOTICE, MAX_SCREEN, toGsm } from "../server/services/ussd";
import { LOCALES } from "../shared/constants";
import { getTranslator } from "../shared/i18n/catalog";
import { en } from "../shared/i18n/messages/en";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type { CompanyRouteDTO, CompanyTripDTO } from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// The USSD engine (SRS 5): menus of SRS 5.2, CON/END answers, the 60-second hold and background
// Mobile Money push of SRS 5.3, and the per-phone rate limit of SRS 8.3.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let operator: TestClient;
let route: CompanyRouteDTO;
const tomorrow = addDays(kigaliDate(), 1);

let numbers = 0;
const newPhone = (prefix = "078") => {
  numbers += 1;
  return `+250${prefix.slice(1)}${String(7_000_000 + numbers)}`;
};

async function post(body: Record<string, string>, options: { secret?: string | null; json?: boolean } = {}) {
  const secret = options.secret === undefined ? "ussd-test-secret" : options.secret;
  const res = await fetch(`${api.base}/ussd${secret ? `?secret=${secret}` : ""}`, {
    method: "POST",
    headers: { "content-type": options.json ? "application/json" : "application/x-www-form-urlencoded" },
    body: options.json ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  });
  const text = await res.text();
  if (res.status === 200) {
    assert.match(text, /^(CON|END) /);
    const screen = text.slice(4);
    assert.ok(gsmLength(screen) <= MAX_SCREEN, `Screen of ${gsmLength(screen)} characters:\n${screen}`);
    assert.ok(isGsm(screen), `Not in the GSM alphabet:\n${screen}`);
  }
  return { status: res.status, text };
}

let sessions = 0;
/** A phone dialling *786*1#: each answer is sent with the cumulative Text, as Africa's Talking does. */
function dial(phone = newPhone()) {
  const sessionId = `ATUid_${++sessions}_${Date.now()}`;
  let text: string | null = null;
  const send = async (input?: string) => {
    text = input === undefined ? "" : text ? `${text}*${input}` : input;
    return (await post({ sessionId, serviceCode: "*786*1#", phoneNumber: phone, text })).text;
  };
  return {
    sessionId,
    phone,
    send,
    repeat: () => post({ sessionId, serviceCode: "*786*1#", phoneNumber: phone, text: text ?? "" }),
  };
}

/** The number in front of a line of a menu: "3" for "3. Fixture Kigali". */
function choice(screen: string, label: string): string {
  const line = screen.split("\n").find((l) => l.includes(label));
  assert.ok(line, `"${label}" is not on the screen:\n${screen}`);
  return line.split(".")[0];
}

/** An express trip tomorrow at `time` on a bus of `seats` seats. */
async function trip(time: string, seats = 29): Promise<CompanyTripDTO> {
  numbers += 1;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: `RAC ${String(100 + numbers).slice(-3)} B`,
    totalSeats: seats,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Eric Driver",
    phone: newPhone(),
    licenseNumber: `DL-U${numbers}`,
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

/** Dials, picks a language and goes to the buses from Kigali to Musanze. */
async function toBuses(language: "1" | "2" | "3", phone?: string) {
  const call = dial(phone);
  await call.send();
  await call.send(language);
  const origins = await call.send("1");
  const destinations = await call.send(choice(origins, "Fixture Kigali"));
  const buses = await call.send(choice(destinations, "Fixture Musanze"));
  return { call, buses };
}

const one = async <T>(sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows[0] as T;

async function eventually<T>(check: () => Promise<T | null> | T | null): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Timed out waiting");
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("ussd-admin@fika.test");
  const admin = api.client();
  await signIn(admin, "admin", "ussd-admin@fika.test");
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  await admin.request("POST", "/admin/companies", {
    name: "Horizon Express",
    registrationNumber: "RDB-USSD-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000400",
    admin: { name: "Ops", email: "ops@ussd.test", password: PASSWORD },
  });
  operator = api.client();
  await signIn(operator, "staff", "ops@ussd.test");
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

describe("USSD menus (SRS 5.2)", () => {
  it("ends the session when no bus is on sale", async () => {
    const call = dial();
    await call.send();
    assert.equal(await call.send("2"), "CON FIKA Main Menu\n1. Book Bus Ticket");
    assert.equal(await call.send("1"), "END No buses are on sale right now. Please try again later.");
  });

  it("books a seat in English and texts the ticket once Mobile Money is approved (SRS 5.3)", async () => {
    await trip("09:30");
    const call = dial();
    assert.equal(await call.send(), `CON ${en.ussd.welcome}`);
    assert.equal(await call.send("2"), "CON FIKA Main Menu\n1. Book Bus Ticket");
    const origins = await call.send("1");
    assert.match(origins, /^CON Select Origin:\n1\. Fixture Kigali\n0\. Back$/);
    const destinations = await call.send("1");
    assert.match(destinations, /^CON Select Destination:\n1\. Fixture Musanze\n0\. Back$/);
    const buses = await call.send("1");
    assert.equal(
      buses,
      "CON Available Buses (Select Trip):\n1. Horizon Express - Tmrw 09:30 (2000RWF)\n0. Back",
    );
    assert.equal(
      await call.send("1"),
      "CON Confirm Booking & Seat Assignment:\nRoute: Fixture Kigali -> Fixture Musanze\nTime: Tmrw 09:30 | Seat: Auto-Assigned\nTotal: 2,000 RWF\n1. Confirm & Pay (MoMo)\n2. Cancel",
    );
    assert.equal(
      await call.send("1"),
      "END MoMo Push sent to your phone. Enter PIN to complete booking. SMS receipt will follow shortly.",
    );

    const session = await one<{ outcome: string; booking_id: string; requests: number; language: string }>(
      "select outcome, booking_id, requests, language from ussd_sessions where session_id = $1",
      [call.sessionId],
    );
    assert.equal(session.outcome, "payment_requested");
    assert.equal(session.language, "en");
    assert.equal(session.requests, 7);
    const booking = await eventually(async () => {
      const row = await one<{ status: string; channel: string; language: string; seats_count: number }>(
        "select status, channel, language, seats_count from bookings where id = $1",
        [session.booking_id],
      );
      return row.status === "confirmed" ? row : null;
    });
    assert.equal(booking.channel, "ussd");
    assert.equal(booking.language, "en");
    assert.equal(booking.seats_count, 1);
    const sms = await eventually(() => consoleOutbox.find((m) => m.to === call.phone) ?? null);
    assert.match(sms.message, /Your ticket is confirmed[\s\S]*Seat: 01[\s\S]*Validation Code: [A-Z0-9]{5}/);
  });

  it("is in Kinyarwanda after choosing 1, and Cancel ends without a booking", async () => {
    const call = dial();
    await call.send();
    assert.equal(await call.send("1"), "CON FIKA Ahabanza\n1. Gukata Itike");
    assert.match(await call.send("1"), /^CON Aho Uva:\n/);
    assert.match(await call.send("1"), /^CON Aho Ujya:\n/);
    assert.match(
      await call.send("1"),
      /^CON Bisi ziboneka \(Hitamo urugendo\):\n1\. Horizon Express - Ejo 09:30/,
    );
    assert.match(
      await call.send("1"),
      /^CON Emeza itike:\n[\s\S]*1\. Emeza wishyure \(MoMo\)\n2\. Hagarika$/,
    );
    assert.equal(await call.send("2"), "END Itike yahagaritswe. Murakoze gukoresha FIKA.");
    const bookings = await one<{ n: number }>(
      "select count(*)::int as n from bookings b join users u on u.id = b.user_id where u.phone_number = $1",
      [call.phone],
    );
    assert.equal(bookings.n, 0);
    const session = await one<{ outcome: string }>(
      "select outcome from ussd_sessions where session_id = $1",
      [call.sessionId],
    );
    assert.equal(session.outcome, "cancelled");
  });

  it("is in French after choosing 3", async () => {
    const { buses } = await toBuses("3");
    assert.match(
      buses,
      /^CON Bus disponibles \(choisissez\) :\n1\. Horizon Express - Dem\. 09:30 \(2000RWF\)/,
    );
  });

  it("says when a choice is wrong and goes back with 0", async () => {
    const call = dial();
    await call.send();
    assert.equal(await call.send("2"), "CON FIKA Main Menu\n1. Book Bus Ticket");
    assert.equal(await call.send("7"), "CON Invalid choice.\nFIKA Main Menu\n1. Book Bus Ticket");
    assert.match(await call.send("1"), /^CON Select Origin:/);
    assert.equal(await call.send("0"), "CON FIKA Main Menu\n1. Book Bus Ticket");
    assert.match(await call.send("1"), /^CON Select Origin:/);
    assert.match(await call.send("1"), /^CON Select Destination:/);
    assert.match(await call.send("0"), /^CON Select Origin:/);
    assert.equal(await call.send("5"), "CON Invalid choice.\nSelect Origin:\n1. Fixture Kigali\n0. Back");
  });

  it("answers a request the network repeats the same way, without booking twice", async () => {
    const { call } = await toBuses("2");
    await call.send("1");
    const confirmed = await call.send("1");
    assert.match(confirmed, /^END MoMo Push sent/);
    // The network repeats the last request: same answer, still one booking.
    const again = await call.repeat();
    assert.equal(again.text, confirmed);
    const bookings = await one<{ n: number }>(
      "select count(*)::int as n from bookings b join users u on u.id = b.user_id where u.phone_number = $1",
      [call.phone],
    );
    assert.equal(bookings.n, 1);
  });

  it("offers the other buses when the chosen one filled up meanwhile (SRS 3.3)", async () => {
    await trip("06:15", 1);
    const first = await toBuses("2");
    const second = await toBuses("2");
    assert.match(first.buses, /1\. Horizon Express - Tmrw 06:15/);
    await second.call.send("1");
    assert.match(await second.call.send("1"), /^END MoMo Push sent/);
    await first.call.send("1");
    assert.equal(
      await first.call.send("1"),
      "CON That bus is now full. Choose another.\nAvailable Buses (Select Trip):\n1. Horizon Express - Tmrw 09:30 (2000RWF)\n0. Back",
    );
  });

  it("refuses a number that can't pay with Mobile Money", async () => {
    const { call } = await toBuses("2", newPhone("075"));
    await call.send("1");
    assert.equal(
      await call.send("1"),
      "END This number can't pay with Mobile Money. Dial from an MTN or Airtel number.",
    );
  });
});

describe("USSD webhook (SRS 5.1, 8.3)", () => {
  it("accepts the SRS field names in JSON", async () => {
    const res = await post(
      { SessionId: "json-1", PhoneNumber: newPhone(), ServiceCode: "*786*1#", Text: "" },
      { json: true },
    );
    assert.equal(res.status, 200);
    assert.equal(res.text, `CON ${en.ussd.welcome}`);
  });

  it("needs the webhook secret", async () => {
    const res = await post(
      { sessionId: "s-1", phoneNumber: newPhone(), serviceCode: "*786*1#", text: "" },
      { secret: null },
    );
    assert.equal(res.status, 403);
  });

  it("allows 10 requests a minute per phone number", async () => {
    // Stay inside one rate-limit window.
    const intoMinute = Date.now() % 60_000;
    if (intoMinute > 50_000) await new Promise((resolve) => setTimeout(resolve, 60_500 - intoMinute));
    const call = dial();
    await call.send();
    await call.send("2");
    for (let i = 0; i < 8; i++) assert.match(await call.send("7"), /^CON Invalid choice\./);
    assert.equal(await call.send("7"), "END Too many attempts. Please try again in a minute.");
  });
});

describe("USSD screens", () => {
  it("keep every text in the GSM alphabet, and notices within their room", () => {
    for (const locale of LOCALES) {
      const t = getTranslator(locale);
      for (const key of Object.keys(en.ussd)) {
        assert.ok(isGsm(t(`ussd.${key}`).replace(/\{\w+\}/g, "")), `${locale} ussd.${key}`);
      }
      for (const key of ["invalid", "noTripsRoute", "tripFull", "tripGone"]) {
        assert.ok(t(`ussd.${key}`).length <= MAX_NOTICE, `${locale} ussd.${key}`);
      }
    }
    assert.equal(toGsm("Gisenyi – Rubavu’s gîte"), "Gisenyi - Rubavu's gite");
  });

  it("page long lists with 98, each page fitting the screen", () => {
    const t = getTranslator("rw");
    const labels = Array.from({ length: 30 }, (_, i) => `Bus park number ${i + 1} (long name)`);
    const seen: string[] = [];
    for (let page = 0; ; page++) {
      for (const notice of [undefined, "x".repeat(MAX_NOTICE)]) {
        const screen = listPage("Aho Uva:", labels, page, t, notice);
        assert.ok(screen.length <= MAX_SCREEN, `page ${page}: ${screen.length}`);
      }
      const lines = listPage("Aho Uva:", labels, page, t).split("\n");
      seen.push(...lines.filter((l) => /^\d+\. Bus park/.test(l)));
      if (!lines.includes("98. Ibindi")) break;
      assert.ok(page < 30);
    }
    assert.deepEqual(
      seen,
      labels.map((l, i) => `${i + 1}. ${l}`),
    );
  });
});
