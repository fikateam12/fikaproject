// `npm run ussd [-- 0788123456]`: dials *786*1# against the local API, as a feature phone would through
// the telecom aggregator (SRS 5). Type the number of a menu line; an empty line hangs up.
import { randomUUID } from "node:crypto";
import readline from "node:readline";
import { readEnvFiles } from "./run-services.mjs";

const env = readEnvFiles();
const phone = process.argv[2] || "0780000104";
// The API answers inside the web app (npm run dev); USSD_URL points elsewhere, e.g. a deployment.
const base = process.env.USSD_URL || `http://localhost:${process.env.WEB_PORT || "4544"}/api/v1/ussd`;
const url = env.USSD_WEBHOOK_SECRET ? `${base}?secret=${encodeURIComponent(env.USSD_WEBHOOK_SECRET)}` : base;
const sessionId = `sim-${randomUUID()}`;

const rl = readline.createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
const inputs = [];
console.log(`Dialling *786*1# from ${phone}\n`);
for (;;) {
  let answer;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        sessionId,
        serviceCode: "*786*1#",
        phoneNumber: phone,
        text: inputs.join("*"),
      }),
    });
    answer = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${answer}`);
  } catch (err) {
    console.error(`The API didn't answer (${err.message}). Is \`npm run dev\` running?`);
    break;
  }
  const [kind, ...screen] = answer.split(" ");
  console.log(`┌${"─".repeat(40)}\n${screen.join(" ").replace(/^/gm, "│ ")}\n└${"─".repeat(40)}`);
  if (kind !== "CON") break;
  process.stdout.write("> ");
  const next = await lines.next();
  const choice = next.done ? "" : next.value.trim();
  if (!next.done && !process.stdin.isTTY) console.log(choice);
  if (!choice) break;
  inputs.push(choice);
}
rl.close();
