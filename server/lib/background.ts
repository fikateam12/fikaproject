import { errorFields, logger } from "./logger";

// Work a request starts but doesn't wait for (SMS receipts, the Mobile Money push of a USSD booking,
// the simulated provider's answer). In a long-running API it simply runs on. On Vercel a function may
// be frozen once it has answered, so the Next.js adapter hands whatever is still pending to
// waitUntil (server/next-adapter.ts) and the work finishes before the function stops.

const pending = new Set<Promise<unknown>>();

/** Runs a task without delaying the answer; failures are logged under `what`. */
export function background(what: string, task: Promise<unknown>): void {
  const tracked: Promise<unknown> = task
    .catch((err) => logger.error(what, errorFields(err)))
    .finally(() => pending.delete(tracked));
  pending.add(tracked);
}

/** Resolves once every background task has finished, including tasks they start themselves. */
export async function backgroundSettled(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}
