import "./helpers/env";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { SignJWT } from "jose";
import type { AuthResponse, CodeSentResponse } from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { lastSmsCode, startTestServer, type TestClient } from "./helpers/http";

// "Continue with Google" against a stand-in for Google's token endpoint: it checks what the API sends
// (client, secret, redirect URI, PKCE verifier) and answers with an ID token for the chosen person.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID as string;
const realFetch = globalThis.fetch;

/** What the next code exchange answers with; the test sets the person and any tampering. */
let googleUser: Record<string, unknown> = {};
/** Codes Google "issued": code → { challenge, nonce, redirectUri } from the authorization request. */
const issued = new Map<string, { challenge: string; nonce: string; redirectUri: string }>();
const googleKey = new TextEncoder().encode("google-signing-key-for-tests-only-0123456789");

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== "https://oauth2.googleapis.com/token") return realFetch(input, init);
    const form = new URLSearchParams(String(init?.body));
    const grant = issued.get(form.get("code") ?? "");
    const verifierOk =
      grant &&
      createHash("sha256")
        .update(form.get("code_verifier") ?? "")
        .digest("base64url") === grant.challenge;
    if (
      !grant ||
      !verifierOk ||
      form.get("client_id") !== CLIENT_ID ||
      form.get("client_secret") !== process.env.GOOGLE_CLIENT_SECRET ||
      form.get("redirect_uri") !== grant.redirectUri ||
      form.get("grant_type") !== "authorization_code"
    ) {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    issued.delete(form.get("code") as string);
    const idToken = await new SignJWT({ nonce: grant.nonce, email_verified: true, ...googleUser })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("https://accounts.google.com")
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(googleKey);
    return Response.json({ access_token: "unused", id_token: idToken, token_type: "Bearer" });
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await api.close();
  await stopDatabase();
});

let numbers = 0;
function newPhone(): string {
  numbers += 1;
  return `+25078${8_000_000 + numbers}`;
}

/** Starts the sign-in like the button does and plays the person choosing their Google account. */
async function viaGoogle(client: TestClient, next?: string, tamper: { state?: string } = {}) {
  const start = await client.request("GET", `/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  assert.equal(start.status, 303);
  const consent = new URL(start.headers.get("location") as string);
  assert.equal(consent.origin + consent.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(consent.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(consent.searchParams.get("code_challenge_method"), "S256");
  assert.equal(consent.searchParams.get("scope"), "openid email profile");
  const redirectUri = consent.searchParams.get("redirect_uri") as string;
  assert.match(redirectUri, /\/api\/v1\/auth\/google\/callback$/);
  const code = `code-${Math.random().toString(36).slice(2)}`;
  issued.set(code, {
    challenge: consent.searchParams.get("code_challenge") as string,
    nonce: consent.searchParams.get("nonce") as string,
    redirectUri,
  });
  const state = tamper.state ?? (consent.searchParams.get("state") as string);
  return client.request("GET", `/auth/google/callback?code=${code}&state=${encodeURIComponent(state)}`);
}

describe("Continue with Google", () => {
  it("is announced in the public configuration", async () => {
    const res = await api.client().request<{ googleSignIn: boolean }>("GET", "/config");
    assert.equal(res.body.googleSignIn, true);
  });

  it("first time: confirms a phone number, opens the account, then signs in at once", async () => {
    const client = api.client();
    const phone = newPhone();
    googleUser = { sub: "google-new-1", name: "Grace Ineza", email: "Grace.Ineza@gmail.com" };

    const back = await viaGoogle(client, "/bookings");
    assert.equal(back.headers.get("location"), "/auth/google?next=%2Fbookings");
    assert.ok(client.cookies.has("fika_google_pending"));
    assert.ok(!client.cookies.has("fika_google"), "the attempt's cookie is used once");

    const pending = await client.request("GET", "/auth/google/pending");
    assert.deepEqual(pending.body, { name: "Grace Ineza", email: "grace.ineza@gmail.com" });

    const sent = await client.request<CodeSentResponse>("POST", "/auth/google/phone", {
      phone: `0${phone.slice(4)}`,
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const wrong = await client.request("POST", "/auth/google/verify", { phone, code: "000000" });
    assert.equal(wrong.status, 400);
    const done = await client.request<AuthResponse>("POST", "/auth/google/verify", {
      phone,
      code: lastSmsCode(phone),
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.account.phone, phone);
    assert.equal(done.body.account.name, "Grace Ineza");
    assert.equal(done.body.account.email, "grace.ineza@gmail.com");
    assert.equal(done.body.account.verified, true);
    assert.ok(!client.cookies.has("fika_google_pending"));

    // Next time, on another device: straight in, to where the person was going.
    const other = api.client();
    const again = await viaGoogle(other, "/bookings");
    assert.equal(again.headers.get("location"), "/bookings");
    const session = await other.request<AuthResponse>("POST", "/auth/refresh");
    assert.equal(session.status, 200);
    assert.equal(session.body.account.id, done.body.account.id);
  });

  it("joins the account a number already has; the password still works", async () => {
    const phone = newPhone();
    const owner = api.client();
    await owner.request("POST", "/auth/register", {
      name: "Eric Mugabo",
      phone,
      password: "correct horse 42",
    });
    const signedUp = await owner.request<AuthResponse>("POST", "/auth/verify", {
      phone,
      code: lastSmsCode(phone),
    });
    assert.equal(signedUp.status, 200);

    const client = api.client();
    googleUser = { sub: "google-existing-2", name: "Someone Else", email: "eric@gmail.com" };
    assert.equal((await viaGoogle(client)).headers.get("location"), "/auth/google");
    await client.request("POST", "/auth/google/phone", { phone });
    const done = await client.request<AuthResponse>("POST", "/auth/google/verify", {
      phone,
      code: lastSmsCode(phone),
    });
    assert.equal(done.status, 200);
    assert.equal(done.body.account.id, signedUp.body.account.id);
    assert.equal(done.body.account.name, "Eric Mugabo", "the name on the account is kept");
    assert.equal(done.body.account.email, "eric@gmail.com", "a missing email is taken from Google");

    const login = await api
      .client()
      .request("POST", "/auth/login", { login: phone, password: "correct horse 42" });
    assert.equal(login.status, 200);
  });

  it("turns away a forged answer, a lost attempt, a cancel and other sites", async () => {
    googleUser = { sub: "google-forged-3" };
    const forged = await viaGoogle(api.client(), undefined, { state: "not-the-state" });
    assert.equal(forged.headers.get("location"), "/auth/login?error=GOOGLE_SIGN_IN_FAILED");

    // An ID token for another sign-in (its nonce) is refused.
    googleUser = { sub: "google-forged-3", nonce: "replayed" };
    const replay = await viaGoogle(api.client());
    assert.equal(replay.headers.get("location"), "/auth/login?error=GOOGLE_SIGN_IN_FAILED");

    // Back from Google without the attempt's cookie (expired, or begun on another address).
    const lost = await api.client().request("GET", "/auth/google/callback?code=x&state=y");
    assert.equal(lost.headers.get("location"), "/auth/login?error=GOOGLE_SIGN_IN_FAILED");

    const cancelled = await api.client().request("GET", "/auth/google/callback?error=access_denied");
    assert.equal(cancelled.headers.get("location"), "/auth/login");

    googleUser = { sub: "google-redirect-4" };
    for (const next of ["//evil.example", "/\\evil.example", "https://evil.example"]) {
      const res = await viaGoogle(api.client(), next);
      assert.equal(res.headers.get("location"), "/auth/google", next);
    }

    const noPending = await api.client().request("POST", "/auth/google/phone", { phone: newPhone() });
    assert.equal(noPending.status, 400);
    assert.equal((noPending.body as { error: { code: string } }).error.code, "GOOGLE_SESSION_EXPIRED");
  });
});
