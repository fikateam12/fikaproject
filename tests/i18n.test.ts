import "./helpers/env";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_LOCALE, LOCALES } from "../shared/constants";
import { resolveLocale } from "../shared/i18n";
import { en } from "../shared/i18n/messages/en";
import { fr } from "../shared/i18n/messages/fr";
import { rw } from "../shared/i18n/messages/rw";
import { sw } from "../shared/i18n/messages/sw";

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, path = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const full = path ? `${path}.${key}` : key;
    if (typeof value === "string") out[full] = value;
    else Object.assign(out, leaves(value, full));
  }
  return out;
}

const english = leaves(en);
const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

// Spelled the same: names, and French words shared with English.
const SAME_TEXT = new Set([
  "API",
  "USSD",
  "CSV",
  "Excel",
  "PDF",
  "Hash",
  "Logo",
  "Mobile Money",
  "MTN MoMo",
  "Airtel Money",
  "Total",
  "Date",
  "Actions",
  "Note",
  "Agent",
  "Agents",
  "Bus",
  "Express",
  "Contact",
  "7. Contact",
  "Conversion",
  "Net",
  "Direct",
  "Commission",
  "Sessions",
  "Message",
  "Messages",
  "Source",
  "Distance (km)",
  "Active",
  "Admin",
  "TIN",
  "Client",
  "Places",
  "{count} place",
  "{count} places",
  "via {stops}",
  "via {via}",
  "{company} - {time} ({price}RWF)",
]);
const hasWords = (text: string) => /[A-Za-z]{2,}/.test(text.replace(/\{\w+\}/g, ""));

for (const [name, catalog] of [
  ["Kinyarwanda", rw],
  ["French", fr],
  ["Swahili", sw],
] as const) {
  describe(`${name} catalog`, () => {
    const translated = leaves(catalog as unknown as Tree);

    it("has every text of the English catalog and nothing else", () => {
      assert.deepEqual(Object.keys(translated).sort(), Object.keys(english).sort());
    });

    it("keeps the placeholders of each text", () => {
      for (const [key, text] of Object.entries(english)) {
        assert.deepEqual(placeholders(translated[key]), placeholders(text), key);
      }
    });

    it("has no text left in English", () => {
      const untranslated = Object.entries(english)
        .filter(([key, text]) => translated[key] === text && hasWords(text) && !SAME_TEXT.has(text))
        .filter(([key]) => !key.startsWith("ussd.welcome") && !key.endsWith("Placeholder"))
        .map(([key]) => key);
      assert.deepEqual(untranslated, []);
    });
  });
}

describe("default language", () => {
  it("is Kinyarwanda, and the first of the choices", () => {
    assert.equal(DEFAULT_LOCALE, "rw");
    assert.equal(LOCALES[0], "rw");
  });

  it("is what the API uses when nothing asks for another", () => {
    assert.equal(resolveLocale(undefined), "rw");
    assert.equal(resolveLocale("de-DE"), "rw");
    assert.equal(resolveLocale("fr-FR,fr;q=0.9"), "fr");
  });
});
