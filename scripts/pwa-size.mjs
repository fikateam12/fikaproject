// SRS 8.1: the passenger web app's initial payload stays within 2 MB, for 3G networks. Opens each
// passenger entry page in a fresh headless Chrome (empty cache, phone screen) against the production
// build and adds up every byte transferred (compressed, with headers) until the page is idle.
// Run after `npm run build:web`: npm run perf:pwa. With the API running on API_PORT, the pages' data
// (stops, popular routes, trips) is counted too.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readEnvFiles, root } from "./run-services.mjs";

const LIMIT = 2_000_000;
const PORT = Number(process.env.PWA_SIZE_PORT || 4546);
const env = readEnvFiles();
const apiPort = env.API_PORT || "4000";

const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const PAGES = [
  ["Home", "/"],
  ["Search results", `/search?from=kigali-nyabugogo&to=musanze&date=${tomorrow}`],
  ["Sign in", "/auth/login"],
  ["Create account", "/auth/register"],
  ["Terms", "/terms"],
];

function browser() {
  const found = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((c) => c && existsSync(c));
  if (!found) throw new Error("No Chrome or Edge found: set CHROME_PATH");
  return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, ms, what) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const value = await check();
      if (value) return value;
    } catch {
      // not ready yet
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** The production web app (standalone server, as `npm start` runs it). */
function startWeb() {
  const standalone = path.join(root, ".next", "standalone", "server.js");
  if (!existsSync(standalone) || !existsSync(path.join(root, ".next", "BUILD_ID"))) {
    throw new Error("No production build found. Run `npm run build:web` first.");
  }
  cpSync(path.join(root, ".next", "static"), path.join(root, ".next", "standalone", ".next", "static"), {
    recursive: true,
  });
  cpSync(path.join(root, "public"), path.join(root, ".next", "standalone", "public"), { recursive: true });
  return spawn(process.execPath, [standalone], {
    env: { ...process.env, NODE_ENV: "production", PORT: String(PORT), HOSTNAME: "127.0.0.1" },
    stdio: "ignore",
  });
}

/** Headless Chrome with the DevTools protocol, over the WebSocket built into Node. */
async function startChrome() {
  const profile = mkdtempSync(path.join(os.tmpdir(), "fika-pwa-size-"));
  const proc = spawn(
    browser(),
    [
      "--headless=new",
      "--disable-gpu",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const [port, wsPath] = await waitFor(
    () => readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").trim().split("\n"),
    30_000,
    "Chrome",
  );
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const listener of listeners) listener(msg);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const close = () => {
    ws.close();
    proc.kill();
    // Chrome may hold the profile for a moment after exiting.
    setTimeout(() => rmSync(profile, { recursive: true, force: true }), 1_000).unref();
  };
  return { send, listeners, close };
}

/** Loads one page in a fresh browser context and returns what it transferred. */
async function measure(chrome, url) {
  const { browserContextId } = await chrome.send("Target.createBrowserContext");
  const { targetId } = await chrome.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await chrome.send("Target.attachToTarget", { targetId, flatten: true });
  const requests = new Map();
  let loaded = false;
  let lastActivity = Date.now();
  const onEvent = (msg) => {
    if (msg.sessionId !== sessionId) return;
    const p = msg.params;
    if (msg.method === "Network.requestWillBeSent") {
      requests.set(p.requestId, { url: p.request.url, type: p.type ?? "Other", bytes: 0, done: false });
    } else if (msg.method === "Network.responseReceived") {
      const r = requests.get(p.requestId);
      if (r) r.responded = true;
    } else if (msg.method === "Network.dataReceived") {
      // Running total, for a response whose body the page never reads to the end.
      const r = requests.get(p.requestId);
      if (r) r.bytes += p.encodedDataLength ?? 0;
    } else if (msg.method === "Network.loadingFinished" || msg.method === "Network.loadingFailed") {
      const r = requests.get(p.requestId);
      if (r) {
        r.done = true;
        r.bytes = p.encodedDataLength ?? 0;
        r.failed = msg.method === "Network.loadingFailed";
      }
    } else if (msg.method === "Page.loadEventFired") {
      loaded = true;
    } else {
      return;
    }
    lastActivity = Date.now();
  };
  chrome.listeners.add(onEvent);
  try {
    await chrome.send("Network.enable", {}, sessionId);
    await chrome.send("Network.setCacheDisabled", { cacheDisabled: true }, sessionId);
    await chrome.send("Page.enable", {}, sessionId);
    await chrome.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
      sessionId,
    );
    await chrome.send("Page.navigate", { url }, sessionId);
    // Loaded, every request answered and nothing new for 2 seconds. (The app doesn't read the body
    // of a refused session refresh, so Chrome never reports that request finished.)
    await waitFor(
      () =>
        loaded &&
        [...requests.values()].every((r) => r.done || r.responded) &&
        Date.now() - lastActivity > 2_000,
      60_000,
      url,
    ).catch((err) => {
      const open = [...requests.values()].filter((r) => !r.done && !r.responded).map((r) => r.url);
      throw new Error(`${err.message} (loaded: ${loaded}; unanswered: ${open.join(", ") || "none"})`);
    });
  } finally {
    chrome.listeners.delete(onEvent);
    await chrome.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
  }
  return [...requests.values()];
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

const apiUp = await fetch(`http://localhost:${apiPort}/api/v1/health`)
  .then((r) => r.ok)
  .catch(() => false);
const web = startWeb();
let failed = false;
let chrome;
try {
  await waitFor(() => fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.status < 500), 60_000, "the web app");
  chrome = await startChrome();
  console.log(`Passenger web app, first visit with an empty cache (SRS 8.1 limit ${kb(LIMIT)})`);
  console.log(apiUp ? "API running: page data included\n" : "API not running: page data not included\n");
  for (const [name, route] of PAGES) {
    // A first run warms the server's compiled pages; the second is measured.
    await measure(chrome, `http://127.0.0.1:${PORT}${route}`);
    const requests = await measure(chrome, `http://127.0.0.1:${PORT}${route}`);
    const total = requests.reduce((sum, r) => sum + r.bytes, 0);
    const byType = {};
    for (const r of requests) byType[r.type] = (byType[r.type] ?? 0) + r.bytes;
    const over = total > LIMIT;
    failed ||= over;
    console.log(
      `${over ? "✖" : "✔"} ${name.padEnd(16)} ${kb(total).padStart(10)}  (${requests.length} requests)`,
    );
    console.log(
      `    ${Object.entries(byType)
        .sort((a, b) => b[1] - a[1])
        .map(([type, bytes]) => `${type} ${kb(bytes)}`)
        .join(" · ")}`,
    );
    const largest = [...requests].sort((a, b) => b.bytes - a.bytes).slice(0, 3);
    for (const r of largest) console.log(`    ${kb(r.bytes).padStart(9)}  ${new URL(r.url).pathname}`);
  }
} finally {
  chrome?.close();
  web.kill();
}
process.exit(failed ? 1 : 0);
