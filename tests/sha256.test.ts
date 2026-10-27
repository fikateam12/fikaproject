import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { sha256HexSync } from "../lib/sha256";

// The desk's fallback SHA-256 (used where Web Crypto is unavailable) must match the API's hashes of
// offline sales exactly.

describe("sha256 fallback", () => {
  it("matches Node's SHA-256 on short, long and non-ASCII text", () => {
    for (const text of [
      "",
      "abc",
      "a".repeat(55),
      "a".repeat(56),
      "x".repeat(1000),
      "Kigali – Musanze ✓|+250788",
    ]) {
      assert.equal(
        sha256HexSync(text),
        crypto.createHash("sha256").update(text).digest("hex"),
        text.slice(0, 20),
      );
    }
  });
});
