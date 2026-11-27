import os from "node:os";
import path from "node:path";

// Imported first by every test file, before any server module reads its configuration: tests run
// with NODE_ENV=test (so .env is never read) against a private in-memory PostgreSQL on this machine.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:${20_000 + (process.pid % 20_000)}/postgres`;
process.env.DATABASE_POOL_MAX = "1";
// Each test client sends its own X-Forwarded-For address, so per-IP rate limits apply per client.
process.env.TRUST_PROXY = "1";
// The mock Mobile Money provider answers almost at once.
process.env.MOCK_PAYMENT_DELAY_MS = "20";
// The USSD webhook checks its shared secret.
process.env.USSD_WEBHOOK_SECRET = "ussd-test-secret";
// Uploaded files (company logos) go to a private temporary folder, never into the project.
process.env.STORAGE_LOCAL_DIR = path.join(os.tmpdir(), `fika-test-uploads-${process.pid}`);
// The scheduler's secret for /internal/jobs.
process.env.CRON_SECRET = "cron-test-secret";
// Sign-in tokens outlive a slow test file (the API default is 15 minutes).
process.env.ACCESS_TOKEN_TTL = "7200";
// "Continue with Google" is set up; tests answer for Google themselves (tests/google-auth.test.ts).
process.env.GOOGLE_CLIENT_ID = "fika-test.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "google-test-secret";
