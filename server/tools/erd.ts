import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// `npm run docs:erd`: draws the entity-relationship diagram (SRS 9.1) from the migrations themselves.
// The migrations run in an in-memory PostgreSQL; tables, primary keys, foreign keys and their
// cardinalities are read back from the catalog and written as Mermaid (docs/erd*.mmd, which GitHub
// shows as diagrams). Headless Chrome then draws them: one readable diagram per area of the system
// (erd-<area>.png), all of them in docs/erd.pdf, and the whole schema at once in docs/erd.svg/.png.

const root = path.resolve(__dirname, "../..");
const migrations = path.join(root, "server", "migrations");
const docs = path.join(root, "docs");

/** The areas of the system, each drawn on its own; tables not listed go to the last one. */
const AREAS: { name: string; title: string; tables: string[] }[] = [
  {
    name: "accounts",
    title: "Accounts, sessions and audit",
    tables: [
      "users",
      "user_sessions",
      "user_preferences",
      "verification_codes",
      "admins",
      "admin_roles",
      "admin_role_permissions",
      "admin_sessions",
      "company_staff",
      "field_agents",
      "staff_sessions",
      "rate_limits",
      "audit_logs",
      "api_request_logs",
      "app_settings",
    ],
  },
  {
    name: "network",
    title: "Places, companies, fleet, routes and trips",
    tables: [
      "provinces",
      "districts",
      "locations",
      "location_fares",
      "companies",
      "company_api_keys",
      "buses",
      "bus_seats",
      "drivers",
      "routes",
      "route_stops",
      "route_schedules",
      "trips",
      "trip_seats",
    ],
  },
  {
    name: "ticketing",
    title: "Bookings, tickets, payments, SMS and USSD",
    tables: [
      "bookings",
      "booking_seats",
      "tickets",
      "ticket_scans",
      "payments",
      "mobile_money_callbacks",
      "payment_refunds",
      "payment_audit_logs",
      "sms_messages",
      "ussd_sessions",
      "notifications",
    ],
  },
  {
    name: "parcels",
    title: "Parcel logistics (SRS 6)",
    tables: ["parcels", "parcel_events", "parcel_code_reservations", "parcel_rates", "parcel_sync_batches"],
  },
  { name: "operations", title: "Station desks, field agents and the clearinghouse", tables: [] },
];

interface Column {
  table: string;
  name: string;
  type: string;
  nullable: boolean;
}
interface ForeignKey {
  table: string;
  column: string;
  refTable: string;
}
interface Diagram {
  name: string;
  title: string;
  source: string;
}

/** Tables the code's SQL reads or writes; the rest come from the original schema and are unused. */
function usedTables(tables: string[]): Set<string> {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // Seed scripts only clean up test data; they don't make a table part of the system.
        if (!["migrations", "tools", "seed"].includes(entry.name)) walk(full);
      } else if (entry.name.endsWith(".ts")) files.push(fs.readFileSync(full, "utf8"));
    }
  };
  walk(path.join(root, "server"));
  const code = files.join("\n");
  return new Set(
    tables.filter(
      (t) =>
        new RegExp(`\\b(from|join|into|update|table)\\s+"?${t}\\b`, "i").test(code) ||
        // Table names kept in strings, e.g. { table: "user_sessions" }.
        code.includes(`"${t}"`),
    ),
  );
}

/** Short type names, as Mermaid wants single words. */
const typeName = (t: string) =>
  ({
    "character varying": "varchar",
    "timestamp with time zone": "timestamptz",
    "double precision": "float",
    character: "char",
    "USER-DEFINED": "enum",
  })[t] ?? t.replace(/\s+/g, "_");

async function readSchema() {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = await PGlite.create();
  for (const file of fs
    .readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    await pg.exec(fs.readFileSync(path.join(migrations, file), "utf8"));
  }
  const columns = (
    await pg.query<{ table: string; name: string; type: string; nullable: string }>(
      `select c.table_name as table, c.column_name as name, c.data_type as type, c.is_nullable as nullable
       from information_schema.columns c join information_schema.tables t
         on t.table_name = c.table_name and t.table_schema = c.table_schema
       where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
         -- a partitioned table is drawn once, not once per month
         and not (select relispartition from pg_class where oid = format('%I', c.table_name)::regclass)
       order by c.table_name, c.ordinal_position`,
    )
  ).rows.map((r): Column => ({ ...r, nullable: r.nullable === "YES" }));
  const keys = (
    await pg.query<{ table: string; column: string; kind: string; columns: number }>(
      `select tc.table_name as table, kcu.column_name as column, tc.constraint_type as kind,
         (select count(*)::int from information_schema.key_column_usage k
          where k.constraint_name = tc.constraint_name and k.table_schema = 'public') as columns
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
       where tc.table_schema = 'public' and tc.constraint_type in ('PRIMARY KEY', 'UNIQUE')`,
    )
  ).rows;
  const foreignKeys = (
    await pg.query<ForeignKey>(
      `select cl.relname as table, a.attname as column, rf.relname as "refTable"
       from pg_constraint c
       join pg_class cl on cl.oid = c.conrelid
       join pg_class rf on rf.oid = c.confrelid
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       join pg_namespace n on n.oid = cl.relnamespace
       where c.contype = 'f' and n.nspname = 'public' and not cl.relispartition
       order by 1, 2`,
    )
  ).rows;
  await pg.close();
  return { columns, keys, foreignKeys };
}

async function main(): Promise<Diagram[]> {
  const { columns, keys, foreignKeys } = await readSchema();
  const tables = [...new Set(columns.map((c) => c.table))].filter((t) => t !== "schema_migrations");
  const used = usedTables(tables);
  const pk = new Set(keys.filter((k) => k.kind === "PRIMARY KEY").map((k) => `${k.table}.${k.column}`));
  // A foreign key that is also unique on its own means one-to-one.
  const unique = new Set(keys.filter((k) => k.columns === 1).map((k) => `${k.table}.${k.column}`));
  const fk = new Set(foreignKeys.map((f) => `${f.table}.${f.column}`));
  const nullable = new Set(columns.filter((c) => c.nullable).map((c) => `${c.table}.${c.name}`));
  const relations = foreignKeys.filter((f) => used.has(f.table) && used.has(f.refTable));

  const entity = (table: string, keysOnly: boolean) => {
    const lines = [`  ${table} {`];
    for (const c of columns.filter((col) => col.table === table)) {
      const id = `${table}.${c.name}`;
      if (keysOnly && !pk.has(id)) continue;
      const marks = [
        pk.has(id) ? "PK" : null,
        fk.has(id) ? "FK" : null,
        !pk.has(id) && unique.has(id) ? "UK" : null,
      ]
        .filter(Boolean)
        .join(", ");
      lines.push(`    ${typeName(c.type)} ${c.name}${marks ? ` ${marks}` : ""}`);
    }
    lines.push("  }");
    return lines;
  };
  const relation = (f: ForeignKey) => {
    const id = `${f.table}.${f.column}`;
    // Parent side: exactly one, or zero-or-one when the reference may be empty.
    const parent = nullable.has(id) ? "|o" : "||";
    // Child side: at most one when the column is unique, else many.
    const child = unique.has(id) ? "o|" : "o{";
    return `  ${f.refTable} ${parent}--${child} ${f.table} : "${f.column}"`;
  };

  const listed = new Set(AREAS.flatMap((a) => a.tables));
  const diagrams: Diagram[] = AREAS.map((area, i) => {
    const own = tables.filter(
      (t) => used.has(t) && (area.tables.includes(t) || (i === AREAS.length - 1 && !listed.has(t))),
    );
    const mine = new Set(own);
    // Relations touching this area; tables from other areas appear with their key only.
    const links = relations.filter((f) => mine.has(f.table) || (mine.has(f.refTable) && mine.has(f.table)));
    const stubs = [...new Set(links.map((f) => f.refTable).filter((t) => !mine.has(t)))];
    return {
      name: area.name,
      title: area.title,
      source: [
        "erDiagram",
        ...own.flatMap((t) => entity(t, false)),
        ...stubs.flatMap((t) => entity(t, true)),
        ...links.map(relation),
      ].join("\n"),
    };
  });
  diagrams.push({
    name: "all",
    title: "The whole schema",
    source: [
      "erDiagram",
      ...tables.filter((t) => used.has(t)).flatMap((t) => entity(t, false)),
      ...relations.map(relation),
    ].join("\n"),
  });

  for (const d of diagrams) {
    fs.writeFileSync(path.join(docs, d.name === "all" ? "erd.mmd" : `erd-${d.name}.mmd`), `${d.source}\n`);
  }
  const unused = tables.filter((t) => !used.has(t));
  fs.writeFileSync(
    path.join(docs, "erd.md"),
    [
      "# FIKA entity-relationship diagram",
      "",
      "Generated from `server/migrations` by `npm run docs:erd` (SRS 9.1). Do not edit these files by hand.",
      "",
      "- `erd.pdf`: one page per area of the system, then the whole schema.",
      ...diagrams
        .filter((d) => d.name !== "all")
        .map((d) => `- \`erd-${d.name}.png\` (\`erd-${d.name}.mmd\`): ${d.title.toLowerCase()}.`),
      "- `erd.svg` / `erd.png` (`erd.mmd`): the whole schema at once; open the SVG to zoom in.",
      "",
      `The diagrams show the ${used.size} tables the code uses, with primary keys (PK), foreign keys (FK),`,
      "single-column unique keys (UK) and the cardinality of each relation: `||` exactly one, `|o` zero",
      "or one, `o{` zero or more; each line is labelled with its foreign key column. In an area's",
      "diagram, tables from other areas show their key only.",
      "",
      `The original schema also has ${unused.length} tables nothing uses yet (kept, unused):`,
      "",
      unused.map((t) => `\`${t}\``).join(", "),
      "",
    ].join("\n"),
  );
  console.log(
    `ERD: ${used.size} tables, ${relations.length} relations, ${unused.length} unused tables listed in erd.md`,
  );
  return diagrams;
}

/** Chrome or Edge, for drawing the diagrams (CHROME_PATH overrides). */
function browser(): string {
  const found = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find((c) => c && fs.existsSync(c));
  if (!found) throw new Error("No Chrome or Edge found: set CHROME_PATH to draw the diagrams");
  return found;
}

const chromeRun = (chrome: string, args: string[]) =>
  execFileSync(chrome, ["--headless=new", "--disable-gpu", ...args], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    timeout: 300_000,
    stdio: ["ignore", "pipe", "ignore"],
  });

/** Draws the diagrams with Mermaid in headless Chrome, then saves SVG, PNG and the PDF. */
function render(diagrams: Diagram[]): void {
  const chrome = browser();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "fika-erd-"));
  // One Chrome run per diagram: Mermaid draws large diagrams slowly, one after the other.
  const draw = path.join(work, "draw.html");
  const drawn = diagrams.map((d) => {
    fs.writeFileSync(
      draw,
      `<!doctype html><meta charset="utf-8"><body><pre class="mermaid">${d.source.replace(/</g, "&lt;")}</pre>
<script type="module">
  import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs";
  mermaid.initialize({ startOnLoad: false, maxTextSize: 500000, maxEdges: 2000, theme: "neutral",
    er: { useMaxWidth: false } });
  await mermaid.run();
  document.body.dataset.drawn = "yes";
</script>`,
    );
    const dom = chromeRun(chrome, ["--virtual-time-budget=120000", "--dump-dom", pathToFileURL(draw).href]);
    const svg = /<svg[\s\S]*<\/svg>/.exec(dom)?.[0];
    if (!svg || !dom.includes('data-drawn="yes"')) {
      throw new Error(`Mermaid did not finish drawing ${d.name} (no network for the Mermaid script?)`);
    }
    const box = /viewBox="([\d.-]+) ([\d.-]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    const width = Math.ceil(Number(box?.[3] ?? 2000));
    const height = Math.ceil(Number(box?.[4] ?? 2000));
    const standalone = svg
      .replace(/<svg /, '<svg xmlns="http://www.w3.org/2000/svg" ')
      .replace(/style="max-width:[^"]*"/, `width="${width}" height="${height}"`);
    return { ...d, svg: standalone, width, height };
  });

  const page = path.join(work, "page.html");
  for (const d of drawn) {
    const base = d.name === "all" ? "erd" : `erd-${d.name}`;
    if (d.name === "all") fs.writeFileSync(path.join(docs, "erd.svg"), d.svg);
    // PNGs at most 6,000 pixels on their longer side.
    const scale = Math.min(1, 6000 / Math.max(d.width, d.height));
    const w = Math.round(d.width * scale);
    const h = Math.round(d.height * scale);
    fs.writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{width:${w}px;height:${h}px}</style>${d.svg}`,
    );
    chromeRun(chrome, [
      "--hide-scrollbars",
      `--window-size=${w},${h}`,
      `--screenshot=${path.join(docs, `${base}.png`)}`,
      pathToFileURL(page).href,
    ]);
  }

  // The PDF: an A3 landscape page per area, then the whole schema, each fitted to its page.
  fs.writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><style>
@page{size:A3 landscape;margin:10mm}html,body{margin:0;font-family:Arial,sans-serif}
section{page-break-after:always;height:268mm;display:flex;flex-direction:column}section:last-child{page-break-after:auto}
h1{font-size:16pt;margin:0 0 4mm}section div{flex:1;min-height:0}
section svg{width:100%;height:100%}
</style>${drawn
      .map(
        (d) =>
          `<section><h1>FIKA database: ${d.title}</h1><div>${d.svg
            .replace(/ width="\d+" height="\d+"/, "")
            .replace(/<svg /, '<svg preserveAspectRatio="xMidYMid meet" ')}</div></section>`,
      )
      .join("")}`,
  );
  chromeRun(chrome, [
    "--no-pdf-header-footer",
    `--print-to-pdf=${path.join(docs, "erd.pdf")}`,
    pathToFileURL(page).href,
  ]);
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`Drawn: ${drawn.map((d) => `${d.name} ${d.width}x${d.height}`).join(", ")}`);
}

main()
  .then((diagrams) => {
    if (process.argv.includes("--render")) render(diagrams);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
