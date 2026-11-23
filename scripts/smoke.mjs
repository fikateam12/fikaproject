// Checks a running FIKA (local or deployed) end to end: the API answers inside the web app, the
// database is up, public data loads, every test account signs in and sees its portal's data, and the
// scheduler's door is closed to strangers. With --book, a test passenger also books one seat with
// simulated Mobile Money and the booking is followed until paid (it stays in the test data).
//
//   npm run smoke -- https://fikaproject.vercel.app
//   SMOKE_PASSWORD=<test password> npm run smoke -- https://fikaproject.vercel.app --book
//
// SMOKE_PASSWORD defaults to SEED_TEST_PASSWORD from .env.
import { readEnvFiles } from "./run-services.mjs";

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? "http://localhost:4544").replace(/\/$/, "");
const book = args.includes("--book");
const env = readEnvFiles();
const password = process.env.SMOKE_PASSWORD ?? env.SEED_TEST_PASSWORD;

let failures = 0;
const ok = (msg) => console.log(`  ✔ ${msg}`);
const fail = (msg) => {
  failures += 1;
  console.log(`  ✖ ${msg}`);
};

async function call(method, path, { token, body, headers = {} } = {}) {
  const started = Date.now();
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, json, text, ms: Date.now() - started, headers: res.headers };
}

async function check(name, fn) {
  try {
    const detail = await fn();
    ok(detail ? `${name}: ${detail}` : name);
  } catch (err) {
    fail(`${name}: ${err.message}`);
  }
}

function expect(cond, message) {
  if (!cond) throw new Error(message);
}

console.log(`FIKA smoke test against ${base}\n`);

await check("API answers inside the web app, database up", async () => {
  const r = await call("GET", "/health");
  expect(r.status === 200, `health answered ${r.status}: ${r.text.slice(0, 120)}`);
  expect(r.json?.db === "up", `database is ${r.json?.db}`);
  return `${r.ms} ms`;
});

let stops = [];
await check("Public data (settings, stops)", async () => {
  const config = await call("GET", "/config");
  expect(config.status === 200, `config answered ${config.status}`);
  const locations = await call("GET", "/locations");
  expect(locations.status === 200 && Array.isArray(locations.json), `locations answered ${locations.status}`);
  stops = locations.json;
  return `${stops.length} stops`;
});

let trip = null;
await check("Search Kigali (Nyabugogo) → Musanze, tomorrow", async () => {
  const from = stops.find((s) => s.name === "Kigali (Nyabugogo)");
  const to = stops.find((s) => s.name === "Musanze");
  expect(from && to, "stops not found");
  const date = new Date(Date.now() + 86_400_000 + 2 * 3_600_000).toISOString().slice(0, 10);
  const r = await call("GET", `/trips/search?from=${from.id}&to=${to.id}&date=${date}`);
  expect(r.status === 200, `search answered ${r.status}`);
  trip = r.json.find((t) => t.seatsAvailable > 0) ?? null;
  return `${r.json.length} trip(s), ${r.ms} ms`;
});

await check("Unknown routes answer 404 as JSON", async () => {
  const r = await call("GET", "/no-such-route");
  expect(r.status === 404 && r.json?.error?.code === "NOT_FOUND", `answered ${r.status}`);
});

await check("Background jobs closed to strangers", async () => {
  const r = await call("GET", "/internal/jobs");
  expect(r.status === 403, `answered ${r.status} (set CRON_SECRET on the host)`);
});

const accounts = [
  ["Master System Admin", "admin", "admin@fika.test", "/admin/companies"],
  ["Transport Operator Admin", "team", "operator@fika.test", "/operator/buses"],
  ["Station Desk Cashier", "team", "cashier@fika.test", "/desk/trips"],
  ["Branch Manager", "team", "branch@fika.test", "/operator/trips"],
  ["FIKA Field Agent", "team", "agent@fika.test", "/agent/dashboard"],
  ["Passenger", "user", "passenger@fika.test", "/bookings"],
];
const tokens = {};
if (!password) {
  fail("Sign-in checks skipped: set SMOKE_PASSWORD (or SEED_TEST_PASSWORD in .env)");
} else {
  for (const [name, account, login, path] of accounts) {
    await check(`${name} signs in and loads ${path}`, async () => {
      const r = await call("POST", "/auth/login", { body: { account, login, password } });
      expect(r.status === 200, `sign-in answered ${r.status}: ${r.json?.error?.code ?? r.text.slice(0, 80)}`);
      expect(/HttpOnly/i.test(r.headers.get("set-cookie") ?? ""), "no session cookie");
      tokens[login] = r.json.accessToken;
      const data = await call("GET", path, { token: r.json.accessToken });
      expect(data.status === 200, `${path} answered ${data.status}`);
    });
  }
}

const passengerToken = tokens["passenger@fika.test"];
if (book && passengerToken && trip) {
  await check("Passenger books a seat and Mobile Money (simulated) confirms it", async () => {
    const r = await call("POST", "/bookings", {
      token: passengerToken,
      headers: { "x-idempotency-key": `smoke-${Date.now()}` },
      body: { tripId: trip.id, seats: 1, payerPhone: "0788123456" },
    });
    expect(r.status === 201, `checkout answered ${r.status}: ${r.json?.error?.code ?? ""}`);
    for (let i = 0; i < 30; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const b = await call("GET", `/bookings/${r.json.id}`, { token: passengerToken });
      if (b.json?.status === "confirmed")
        return `${b.json.reference}, ticket ${b.json.tickets[0]?.ticketCode}`;
      expect(b.json?.status === "pending_payment", `booking became ${b.json?.status}`);
    }
    throw new Error("still pending after 60 s");
  });
}

// Parcels (SRS 6): the Nyabugogo cashier logs one for Musanze; the agency owner, who may hand over
// at any branch, releases it against the receiver's number and pickup code.
const cashierToken = tokens["cashier@fika.test"];
const ownerToken = tokens["operator@fika.test"];
if (book && cashierToken && ownerToken) {
  await check("Parcel logged at the desk, handed over with its pickup code, receipt link valid", async () => {
    const musanze = stops.find((s) => s.name === "Musanze");
    expect(musanze, "Musanze not found");
    const receiver = "0788765432";
    const r = await call("POST", "/desk/parcels", {
      token: cashierToken,
      headers: { "x-idempotency-key": `smoke-parcel-${Date.now()}` },
      body: {
        destinationStationId: musanze.id,
        senderName: "Smoke Sender",
        senderPhone: "0788765431",
        receiverName: "Smoke Receiver",
        receiverPhone: receiver,
        description: "Smoke test envelope",
        feeRwf: 500,
        paymentMethod: "cash",
      },
    });
    expect(r.status === 201, `intake answered ${r.status}: ${r.json?.error?.code ?? r.text.slice(0, 80)}`);
    const token = r.json.receiptUrl.split("/p/")[1];
    const receipt = await call("GET", `/parcels/receipt/${token}`);
    expect(receipt.json?.pickupCode === r.json.pickupCode, "the receipt link doesn't show the pickup code");
    const handover = await call("POST", "/desk/parcels/handover", {
      token: ownerToken,
      body: { receiverPhone: receiver, pickupCode: r.json.pickupCode },
    });
    expect(
      handover.json?.status === "delivered",
      `handover answered ${handover.status}: ${handover.json?.error?.code ?? ""}`,
    );
    return `${r.json.parcel.code}, delivered`;
  });
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
