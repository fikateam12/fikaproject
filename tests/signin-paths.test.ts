import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { routeSignin, SIGNIN_PAGES, signinPaths } from "../server/lib/signin-paths";

describe("secret sign-in addresses", () => {
  const paths = signinPaths({ STAFF_SIGNIN_PATH: "/team-abc12345", ADMIN_SIGNIN_PATH: "boss-xyz98765/" });

  it("shows each sign-in page at its own secret address", () => {
    assert.deepEqual(routeSignin("/team-abc12345", paths), { show: SIGNIN_PAGES.staff });
    assert.deepEqual(routeSignin("/boss-xyz98765", paths), { show: SIGNIN_PAGES.admin });
    assert.deepEqual(routeSignin("/Team-ABC12345/", paths), { show: SIGNIN_PAGES.staff });
  });

  it("hides the sign-in pages at their real routes", () => {
    for (const path of ["/auth/staff", "/auth/admin", "/auth/staff/", "/AUTH/Admin", "/auth/staff/x"]) {
      assert.equal(routeSignin(path, paths), "hide", path);
    }
  });

  it("leaves every other page alone", () => {
    for (const path of [
      "/",
      "/auth/login",
      "/auth/register",
      "/book/1",
      "/team-abc1234",
      "/api",
      "/auth/staffs",
    ]) {
      assert.equal(routeSignin(path, paths), null, path);
    }
  });

  it("keeps the built-in addresses when the settings are missing or unusable", () => {
    const fallback = signinPaths({});
    assert.deepEqual(signinPaths({ STAFF_SIGNIN_PATH: "a/b", ADMIN_SIGNIN_PATH: "short" }), fallback);
    assert.notEqual(fallback.staff, fallback.admin);
    for (const path of Object.values(fallback)) assert.match(path, /^\/[a-z0-9-]{8,}$/);
  });
});
