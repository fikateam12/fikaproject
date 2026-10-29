// `npm run dev`: the web app with hot reload, with the API inside it at /api/v1 (as on Vercel).
// To run the API as a separate server instead: `npm run dev:api`, and start the web app with
// EXTERNAL_API_URL=http://localhost:4000.
import { existsSync } from "node:fs";
import path from "node:path";
import { assertPortFree, paint, readEnvFiles, root, runServices } from "./run-services.mjs";

const env = readEnvFiles();
const webPort = process.env.WEB_PORT || "4544";

const next = path.join(root, "node_modules", "next", "dist", "bin", "next");
if (!existsSync(next)) {
  console.error("Dependencies are missing. Run `npm install` first.");
  process.exit(1);
}

try {
  await assertPortFree(webPort, "web app");
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

console.log(paint("1", "FIKA development"));
console.log(`  web  ${paint("4", `http://localhost:${webPort}`)}`);
console.log(`  api  ${paint("4", `http://localhost:${webPort}/api/v1/health`)}`);
if (!env.DATABASE_URL) {
  console.log(
    paint(
      "33",
      "  No DATABASE_URL set: the API runs without a database (health check only).\n  Set DATABASE_URL in .env to your PostgreSQL connection string.",
    ),
  );
}
console.log("");

runServices([{ name: "web", color: "35", args: [next, "dev", "-p", webPort] }]);
