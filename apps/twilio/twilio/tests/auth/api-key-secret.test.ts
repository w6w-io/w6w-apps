import { test } from "node:test";
import type { HookContext } from "@w6w/types";
import { assertEquals } from "../_assert.ts";
import { mockCtx } from "../_helpers.ts";
import apiKeySecret from "../../auth/api-key-secret.ts";
import apiKey from "../../auth/api-key.ts";
import app from "../../index.ts";

const credential = { accountSid: "AC_test", apiKeySid: "SK_test", apiKeySecret: "s3cret" };
const basic = `Basic ${btoa("SK_test:s3cret")}`;

test("api-key-secret: both auth methods are offered, the existing key unchanged", () => {
  assertEquals(app.auth?.map((a) => a.key), ["api-key", "api-key-secret"]);
  assertEquals(apiKey.displayName, "Auth Token");
});

test("api-key-secret: signs with the key SID and secret, not the Account SID", () => {
  // deno-lint-ignore no-explicit-any
  const signed = (apiKeySecret.sign as any)({
    request: { url: "https://api.twilio.com/x", method: "GET", headers: {} },
    credential,
  });
  assertEquals(signed.headers["authorization"], basic);
});

test("api-key-secret: afterConnect surfaces the Account SID for account-scoped URLs", async () => {
  // deno-lint-ignore no-explicit-any
  const display = await (apiKeySecret.afterConnect as any)({ credential });
  assertEquals(display, { accountSid: "AC_test" });
});

// deno-lint-ignore no-explicit-any
const runTest = (ctx: HookContext) => (apiKeySecret.test as any)({ credential }, ctx);

test("api-key-secret: test probes the account with the key and passes on 200", async () => {
  const { ctx, calls } = mockCtx([{ body: { sid: "AC_test" } }]);
  assertEquals((await runTest(ctx)).ok, true);
  assertEquals(new URL(calls[0].url).pathname, "/2010-04-01/Accounts/AC_test.json");
  assertEquals(calls[0].headers["authorization"], basic);
});

test("api-key-secret: a 403 (restricted key) still passes; a 401 fails with guidance", async () => {
  const restricted = await runTest(mockCtx([{ status: 403, body: { code: 20403 } }]).ctx);
  assertEquals(restricted.ok, true);
  const rejected = await runTest(mockCtx([{ status: 401, body: { code: 20003 } }]).ctx);
  assertEquals(rejected.ok, false);
  assertEquals(/API key/.test(rejected.message), true);
});
