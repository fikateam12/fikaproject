import "./helpers/env";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { publicWebUrl } from "../server/config";
import { duplicateText, validationText } from "../shared/form-errors";
import { getTranslator } from "../shared/i18n/catalog";
import { formatNumber, groupDigits } from "../shared/money";

// Figures grouped by thousands, the public address in links and QR codes, and error messages that
// name the field at fault.

describe("figures", () => {
  it("groups four digits or more with commas", () => {
    assert.equal(formatNumber(999), "999");
    assert.equal(formatNumber(1000), "1,000");
    assert.equal(formatNumber(1234567), "1,234,567");
    assert.equal(formatNumber(2500.5), "2,500.5");
  });

  it("groups what is typed in a field, keeping a decimal part", () => {
    assert.equal(groupDigits(""), "");
    assert.equal(groupDigits("950"), "950");
    assert.equal(groupDigits("12500"), "12,500");
    assert.equal(groupDigits("1250.75"), "1,250.75");
    assert.equal(groupDigits("1250."), "1,250.");
  });

  it("groups numbers in messages, but not codes or sequence numbers", () => {
    const t = getTranslator("en");
    assert.equal(t("desk.sell.seatsFree", { count: 1500 }), "1,500 seats free");
    assert.equal(t("notifications.otpSms", { code: "123456", minutes: 10 }).includes("123456"), true);
    assert.ok(t("backoffice.audit.broken", { seq: 12345, reason: "x" }).includes("#12345"));
  });
});

describe("the public address in links and QR codes", () => {
  it("is WEB_URL when it is set", () => {
    assert.equal(publicWebUrl({ WEB_URL: "https://fika.rw/" }), "https://fika.rw");
    assert.equal(
      publicWebUrl({ WEB_URL: "https://fika.rw", VERCEL_PROJECT_PRODUCTION_URL: "fikaproject.vercel.app" }),
      "https://fika.rw",
    );
  });

  it("is the Vercel domain when WEB_URL is missing or points to this computer", () => {
    assert.equal(
      publicWebUrl({
        VERCEL_PROJECT_PRODUCTION_URL: "fikaproject.vercel.app",
        VERCEL_URL: "x-123.vercel.app",
      }),
      "https://fikaproject.vercel.app",
    );
    assert.equal(
      publicWebUrl({
        WEB_URL: "http://localhost:4544",
        VERCEL_PROJECT_PRODUCTION_URL: "fikaproject.vercel.app",
      }),
      "https://fikaproject.vercel.app",
    );
    assert.equal(publicWebUrl({ VERCEL_URL: "fika-abc.vercel.app" }), "https://fika-abc.vercel.app");
  });

  it("is localhost on a developer's computer", () => {
    assert.equal(publicWebUrl({}), "http://localhost:4544");
    assert.equal(publicWebUrl({ WEB_URL: "http://localhost:3000" }), "http://localhost:3000");
  });
});

describe("input error messages", () => {
  const t = getTranslator("en");

  it("name each field at fault and what is wrong", () => {
    assert.equal(
      validationText(
        [
          {
            path: "name",
            code: "invalid_type",
            message: "Invalid input: expected string, received undefined",
          },
          { path: "password", code: "too_small", minimum: 8, origin: "string" },
          { path: "email", code: "invalid_format", format: "email" },
          { path: "phone", code: "custom", message: "PHONE_INVALID" },
        ],
        t,
      ),
      "Full name: Fill this in. Password: Use at least 8 characters. Email address: Enter a valid email address. And 1 more field.",
    );
    assert.equal(
      validationText([{ path: "stops.0.plateNumber", code: "too_big", maximum: 20, origin: "string" }], t),
      "Plate number: Use at most 20 characters.",
    );
    assert.equal(validationText(undefined, t), null);
  });

  it("name the field that is already taken", () => {
    assert.equal(
      duplicateText({ field: "email" }, t),
      "Email address: Already in use. Enter a different one.",
    );
    assert.equal(duplicateText(undefined, t), null);
  });
});
