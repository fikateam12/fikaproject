import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { consoleEmailOutbox } from "../server/integrations/messaging";
import { backgroundSettled } from "../server/lib/background";
import { signinPaths } from "../server/lib/signin-paths";
import type { CompanyDetailDTO, FieldAgentDTO } from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// Accounts the FIKA team opens get their sign-in details by email; accounts an agency opens for its
// own people are handed over by the agency, so no email goes out for them.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let admin: TestClient;
let places: Awaited<ReturnType<typeof createPlaces>>;

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("team@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "team@fika.test");
});
after(async () => {
  await api.close();
  await stopDatabase();
});

async function emailsTo(address: string) {
  await backgroundSettled();
  return consoleEmailOutbox.filter((m) => m.to === address);
}

const signInUrl = () => `http://localhost:4544${signinPaths().staff}`;

describe("sign-in details by email", () => {
  let company: CompanyDetailDTO;

  it("a new agency's super admin gets the address, login and password", async () => {
    const res = await admin.request<CompanyDetailDTO>(
      "POST",
      "/admin/companies",
      {
        name: "Horizon Express",
        registrationNumber: "RDB-MAIL-1",
        tin: "123456789",
        contactPhone: "0788 000 200",
        headquartersId: places.kigali,
        admin: { name: "Claudine Mukamana", email: "claudine@horizon.test", password: PASSWORD },
      },
      { "accept-language": "en" },
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    company = res.body;
    const [mail, ...more] = await emailsTo("claudine@horizon.test");
    assert.equal(more.length, 0);
    assert.equal(mail.subject, "Your FIKA account");
    assert.match(mail.text, /^Hello Claudine,/);
    assert.ok(mail.text.includes("Agency Super Admin, Horizon Express"));
    assert.ok(mail.text.includes(`Sign in at: ${signInUrl()}`));
    assert.ok(mail.text.includes("Login: claudine@horizon.test"));
    assert.ok(mail.text.includes(`Password: ${PASSWORD}`));
  });

  it("is written in the language the FIKA admin uses", async () => {
    const res = await admin.request(
      "POST",
      `/admin/companies/${company.id}/staff`,
      {
        role: "branch_manager",
        name: "Patrick Habimana",
        email: "patrick@horizon.test",
        password: PASSWORD,
        stationId: places.kigali,
      },
      { "accept-language": "fr" },
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const [mail] = await emailsTo("patrick@horizon.test");
    assert.equal(mail.subject, "Votre compte FIKA");
    assert.match(mail.text, /^Bonjour Patrick,/);
    assert.ok(mail.text.includes("Chef d'agence, Horizon Express"), "the role is translated too");
  });

  it("no email when the agency opens an account for its own people", async () => {
    const owner = api.client();
    await signIn(owner, "staff", "claudine@horizon.test");
    const res = await owner.request("POST", "/operator/staff", {
      name: "Diane Uwera",
      email: "diane@horizon.test",
      password: PASSWORD,
      stationId: places.kigali,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await emailsTo("diane@horizon.test")).length, 0);
  });

  it("a field agent gets theirs with the agent code, and a new password when FIKA resets it", async () => {
    const res = await admin.request<FieldAgentDTO>("POST", "/admin/agents", {
      name: "Eric Nshimiyimana",
      phone: "0788 555 001",
      email: "eric.agent@fika.test",
      password: PASSWORD,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const [created] = await emailsTo("eric.agent@fika.test");
    assert.ok(created.text.includes(`Fika Agent, ${res.body.agentCode}`));

    const reset = await admin.request("POST", `/admin/agents/${res.body.id}/password`, {
      password: "another secret 77",
    });
    assert.equal(reset.status, 204);
    const [, mail] = await emailsTo("eric.agent@fika.test");
    assert.equal(mail.subject, "Your new FIKA password");
    assert.ok(mail.text.includes("New password: another secret 77"));
  });

  it("an account without an email address simply gets none", async () => {
    const before = consoleEmailOutbox.length;
    const res = await admin.request("POST", "/admin/agents", {
      name: "Alice Ingabire",
      phone: "0788 555 002",
      password: PASSWORD,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    await backgroundSettled();
    assert.equal(consoleEmailOutbox.length, before);
  });
});
