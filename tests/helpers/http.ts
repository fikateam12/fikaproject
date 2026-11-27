import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import express from "express";
import { createApp } from "../../server/app";
import { consoleOutbox } from "../../server/integrations/messaging";

// API documentation (SRS 9.2): with FIKA_CAPTURE_EXAMPLES set to a folder, every JSON answer the
// tests receive is recorded there with its route, status and request body, and
// `npm run docs:examples` writes them into docs/openapi.yaml as concrete examples.
const captureDir = process.env.FIKA_CAPTURE_EXAMPLES;
if (captureDir) {
  const file = path.join(captureDir, `${process.pid}.jsonl`);
  const json = express.response.json;
  express.response.json = function (this: express.Response, body: unknown) {
    const req = this.req;
    if (req.route) {
      const entry = {
        method: req.method,
        path: req.route.path,
        status: this.statusCode,
        request: req.body,
        response: body,
      };
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
    }
    return json.call(this, body);
  } as express.Response["json"];
}

export interface TestResponse<T> {
  status: number;
  body: T;
  headers: Headers;
}

export interface TestClient {
  /** The client's own IP address (sent as X-Forwarded-For), so per-IP limits don't mix tests. */
  ip: string;
  /** Cookies the API set, as a browser would keep them. */
  cookies: Map<string, string>;
  token: string | null;
  request<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<TestResponse<T>>;
}

/** Runs the API on a free local port. */
export async function startTestServer() {
  const server = http.createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  let clients = 0;

  function client(): TestClient {
    clients += 1;
    const self: TestClient = {
      ip: `10.0.${Math.floor(clients / 250)}.${(clients % 250) + 1}`,
      cookies: new Map(),
      token: null,
      async request<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>) {
        const headers: Record<string, string> = {
          "accept-language": "en",
          ...extraHeaders,
          "x-forwarded-for": self.ip,
        };
        if (self.token) headers.authorization = `Bearer ${self.token}`;
        if (self.cookies.size) headers.cookie = [...self.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
        if (body !== undefined) headers["content-type"] = "application/json";
        const res = await fetch(`${base}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          // Redirects (Continue with Google) are checked, not followed.
          redirect: "manual",
        });
        for (const cookie of res.headers.getSetCookie()) {
          const [pair, ...attributes] = cookie.split(";");
          const eq = pair.indexOf("=");
          const name = pair.slice(0, eq).trim();
          const value = pair.slice(eq + 1).trim();
          const expired = attributes.some((a) => /^\s*expires=Thu, 01 Jan 1970/i.test(a));
          if (!value || expired) self.cookies.delete(name);
          else self.cookies.set(name, value);
        }
        const text = await res.text();
        const json = res.headers.get("content-type")?.includes("json");
        const parsed = text ? (json ? JSON.parse(text) : text) : undefined;
        return { status: res.status, body: parsed as T, headers: res.headers };
      },
    };
    return self;
  }

  return { client, base, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** The last verification code texted to a number by the console SMS provider. */
export function lastSmsCode(phone: string): string {
  const message = consoleOutbox.findLast((m) => m.to === phone);
  const code = message && /\b(\d{6})\b/.exec(message.message)?.[1];
  if (!code) throw new Error(`No code was texted to ${phone}`);
  return code;
}
