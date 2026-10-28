import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Concrete examples in docs/openapi.yaml (SRS 9.2): runs the test suite with FIKA_CAPTURE_EXAMPLES,
// which records every JSON answer with its route, status and request body, then writes one example
// per documented response (and per request body) into the spec. Every operation also gets the
// shared 400, 401 and 500 answers, which carry their own examples.
//
//   npm run docs:examples                 runs the tests (about 5 minutes), then updates the spec
//   npm run docs:examples -- --from DIR   reuses the captures of an earlier run

const root = path.resolve(__dirname, "../..");
const specFile = path.join(root, "docs", "openapi.yaml");

interface Capture {
  method: string;
  path: string;
  status: number;
  request: unknown;
  response: unknown;
}

function capture(): string {
  const from = process.argv.indexOf("--from");
  if (from > 0) return process.argv[from + 1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fika-examples-"));
  console.log(`Running the tests to capture examples (into ${dir})…`);
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--test", "--test-force-exit", "tests/**/*.test.ts"],
    {
      cwd: root,
      env: { ...process.env, FIKA_CAPTURE_EXAMPLES: dir },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  if (run.status !== 0) throw new Error("The tests failed: fix them before writing examples");
  return dir;
}

/** Shortens what would make an example unreadable: long lists, tokens, file contents. */
function trim(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.slice(0, depth === 0 ? 2 : 3).map((v) => trim(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trim(v, depth + 1)]));
  }
  if (typeof value === "string" && value.length > 90) return `${value.slice(0, 40)}…`;
  return value;
}

const BARE_KEY = /^[A-Za-z_][\w]*$/;

/** A JSON value as block YAML, every string double-quoted. */
function yaml(value: unknown, indent: number): string[] {
  const pad = " ".repeat(indent);
  const scalar = (v: unknown) => (typeof v === "string" ? JSON.stringify(v) : String(v));
  const key = (k: string) => (BARE_KEY.test(k) ? k : JSON.stringify(k));
  if (Array.isArray(value)) {
    if (!value.length) return [`${pad}[]`];
    return value.flatMap((item) => {
      if (item && typeof item === "object" && !Array.isArray(item) && Object.keys(item).length) {
        const [first, ...rest] = yaml(item, indent + 2);
        return [`${pad}- ${first.trimStart()}`, ...rest];
      }
      return yaml(item, indent + 2).map((line, i) => (i === 0 ? `${pad}- ${line.trimStart()}` : line));
    });
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (!entries.length) return [`${pad}{}`];
    return entries.flatMap(([k, v]) => {
      const nested = v && typeof v === "object" && (Array.isArray(v) ? v.length : Object.keys(v).length);
      return nested
        ? [`${pad}${key(k)}:`, ...yaml(v, indent + 2)]
        : [`${pad}${key(k)}: ${yaml(v, 0)[0].trim()}`];
    });
  }
  return [`${pad}${scalar(value)}`];
}

const indentOf = (line: string) =>
  line.trim() ? line.length - line.trimStart().length : Number.POSITIVE_INFINITY;

/** The end (exclusive) of the block starting at line i: the next line indented as much or less. */
function blockEnd(lines: string[], i: number): number {
  const own = indentOf(lines[i]);
  let j = i + 1;
  while (j < lines.length && indentOf(lines[j]) > own) j++;
  // Leave trailing blank lines outside the block.
  while (j - 1 > i && !lines[j - 1].trim()) j--;
  return j;
}

/** Child keys of the block at line i, one level deeper. */
function children(lines: string[], i: number): { key: string; line: number }[] {
  const end = blockEnd(lines, i);
  const depth = indentOf(lines[i]) + 2;
  const out: { key: string; line: number }[] = [];
  for (let j = i + 1; j < end; j++) {
    if (indentOf(lines[j]) === depth && !lines[j].trimStart().startsWith("#")) {
      out.push({ key: lines[j].trim().replace(/:.*$/, "").replace(/^"|"$/g, ""), line: j });
    }
  }
  return out;
}

/** Puts `example:` (replacing any) under the application/json block at line i. */
function setExample(lines: string[], jsonLine: number, value: unknown): void {
  const keys = children(lines, jsonLine);
  const depth = indentOf(lines[jsonLine]) + 2;
  const block = yaml(trim(value), depth + 2);
  const replacement = [`${" ".repeat(depth)}example:`, ...block];
  const existing = keys.find((k) => k.key === "example" || k.key === "examples");
  if (existing) {
    lines.splice(existing.line, blockEnd(lines, existing.line) - existing.line, ...replacement);
  } else {
    lines.splice(blockEnd(lines, jsonLine), 0, ...replacement);
  }
}

const toOpenApi = (expressPath: string) => expressPath.replace(/:(\w+)/g, "{$1}");

/** The application/json block of a response or request body at line i, if any. */
function jsonBlock(lines: string[], i: number): number | undefined {
  const content = children(lines, i).find((k) => k.key === "content");
  return content && children(lines, content.line).find((k) => k.key === "application/json")?.line;
}

/** The schema a JSON block refers to ("Trip"), and whether it is a list of them. */
function schemaOf(lines: string[], jsonLine: number): { ref: string; list: boolean } | null {
  const schema = children(lines, jsonLine).find((k) => k.key === "schema");
  const text = schema ? lines.slice(schema.line, blockEnd(lines, schema.line)).join(" ") : "";
  const ref = /#\/components\/schemas\/(\w+)/.exec(text)?.[1];
  return ref ? { ref, list: /type:\s*array/.test(text) } : null;
}

function main() {
  const dir = capture();
  const captures: Capture[] = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean))
    .map((l) => JSON.parse(l) as Capture);
  // The first capture of each operation and status: tests set up the plain case before the edge ones.
  const byOp = new Map<string, Map<number, Capture>>();
  for (const c of captures) {
    const op = `${c.method.toLowerCase()} ${toOpenApi(c.path)}`;
    const statuses = byOp.get(op) ?? new Map<number, Capture>();
    if (!statuses.has(c.status)) statuses.set(c.status, c);
    byOp.set(op, statuses);
  }

  const lines = fs.readFileSync(specFile, "utf8").split(/\r?\n/);
  const pathsLine = lines.indexOf("paths:");
  const documented = new Set<string>();
  let responses = 0;
  let requests = 0;
  let shared = 0;
  const missing: string[] = [];

  // Walk the operations from the bottom up, so inserting lines never shifts one still to visit.
  const ops: { op: string; line: number }[] = [];
  for (const p of children(lines, pathsLine)) {
    for (const m of children(lines, p.line)) {
      if (["get", "post", "put", "patch", "delete"].includes(m.key))
        ops.push({ op: `${m.key} ${p.key}`, line: m.line });
    }
  }
  // One captured object per schema, for operations the tests never answered successfully but
  // that return the same thing as another one (GET /trips/{id} returns a Trip, like the search).
  const bySchema = new Map<string, unknown>();
  for (const { op, line } of ops) {
    const responsesKey = children(lines, line).find((k) => k.key === "responses");
    for (const s of responsesKey ? children(lines, responsesKey.line) : []) {
      const c = byOp.get(op)?.get(Number(s.key));
      const json = Number(s.key) < 300 && c ? jsonBlock(lines, s.line) : undefined;
      const schema = json === undefined ? null : schemaOf(lines, json);
      if (!c || !schema || bySchema.has(schema.ref)) continue;
      const value = schema.list ? (c.response as unknown[])[0] : c.response;
      if (value !== undefined) bySchema.set(schema.ref, value);
    }
  }
  for (const { op, line } of ops.reverse()) {
    documented.add(op);
    const found = byOp.get(op);
    const opKeys = children(lines, line);
    const responsesKey = opKeys.find((k) => k.key === "responses");
    if (!responsesKey) continue;

    // Shared failures every operation can answer (SRS 9.2): 400, 401 for signed-in routes, 500.
    const statusKeys = children(lines, responsesKey.line);
    const has = (s: string) => statusKeys.some((k) => k.key === s);
    const add: [number, string][] = [];
    const takesInput =
      opKeys.some((k) => k.key === "requestBody" || k.key === "parameters") || op.includes("{");
    if (takesInput && !has("400")) add.push([400, "BadRequest"]);
    if (opKeys.some((k) => k.key === "security") && !has("401")) add.push([401, "Unauthorized"]);
    if (!has("500")) add.push([500, "ServerError"]);
    // Each in numeric order among the documented answers, the last one first.
    const pad = " ".repeat(indentOf(lines[responsesKey.line]) + 2);
    for (const [status, component] of add.reverse()) {
      const next = children(lines, responsesKey.line).find((k) => Number(k.key) > status);
      const at = next ? next.line : blockEnd(lines, responsesKey.line);
      lines.splice(at, 0, `${pad}"${status}": { $ref: "#/components/responses/${component}" }`);
      shared += 1;
    }

    // Examples from the captures, bottom up within the operation too.
    let success: Capture | undefined;
    for (const s of children(lines, responsesKey.line).reverse()) {
      const status = Number(s.key);
      const c = found?.get(status);
      if (status < 300 && c) success ??= c;
      if (lines[s.line].includes("{")) continue;
      const json = jsonBlock(lines, s.line);
      if (json === undefined) continue;
      if (c) {
        setExample(lines, json, c.response);
        responses += 1;
        continue;
      }
      // No capture: borrow the same schema's, unless the spec already has an example.
      const schema = status < 300 ? schemaOf(lines, json) : null;
      const borrowed = schema && bySchema.get(schema.ref);
      const hasExample = children(lines, json).some((k) => k.key === "example" || k.key === "examples");
      if (borrowed && !hasExample) {
        setExample(lines, json, schema.list ? [borrowed] : borrowed);
        responses += 1;
      }
    }
    if (found && ![...found.keys()].some((s) => s < 300)) missing.push(op);
    if (!found) missing.push(op);

    const body = opKeys.find((k) => k.key === "requestBody");
    const request = success?.request;
    if (body && request && typeof request === "object" && Object.keys(request).length) {
      const json = jsonBlock(lines, body.line);
      if (json !== undefined) {
        setExample(lines, json, request);
        requests += 1;
      }
    }
  }

  fs.writeFileSync(specFile, `${lines.join("\n").replace(/\n*$/, "")}\n`);
  console.log(
    `Examples written: ${responses} responses, ${requests} request bodies; ${shared} shared answers added`,
  );
  // Routes the tests make up for themselves (e.g. a scope check on a throwaway app) aren't the API's.
  const undocumented = [...byOp.keys()].filter((op) => !documented.has(op) && op !== "get /fleet");
  if (undocumented.length)
    console.log(`Answered in the tests but not in the spec: ${undocumented.join(", ")}`);
  if (missing.length)
    console.log(`No successful answer in the tests (example to write by hand): ${missing.join(", ")}`);
}

main();
