import { test } from "node:test";
import assert from "node:assert/strict";
import { objectInput, query, retryPolicy } from "../../lib/client.ts";
import { mockCtx } from "../_helpers.ts";
import { unauthorized } from "../fixtures.ts";

test("GraphQL uses only host fetch, with variables and no authorization or logging", async () => {
  const { ctx, calls, logs } = mockCtx([{ body: { data: { viewer: { id: "p" } } } }]);
  await query(ctx, "query Q($id: ID!) { node(id: $id) { id } }", { id: 'a"} injection' }, "Q");
  assert.equal(calls[0].url, "https://partners-endpoint.dice.fm/graphql");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.authorization, undefined);
  assert.deepEqual(JSON.parse(calls[0].body!).variables, { id: 'a"} injection' });
  assert.equal(JSON.parse(calls[0].body!).operationName, "Q");
  assert.deepEqual(logs, []);
});

for (const status of [200, 401, 500]) {
  test(`DICE's auth envelope is rejected independently of HTTP ${status}`, async () => {
    const { ctx } = mockCtx([{ status, body: unauthorized }]);
    await assert.rejects(() => query(ctx, "{ viewer { id } }"), /error_unauthorized/);
  });
}
for (const data of [undefined, { viewer: { id: "partial" } }]) {
  test(`GraphQL errors fail ${data ? "partial success" : "empty data"} and do not echo values`, async () => {
    const { ctx } = mockCtx([{
      body: { data, errors: [{ message: "private-email@example.com" }] },
    }]);
    await assert.rejects(() => query(ctx, "{ viewer { id } }"), (error: Error) => {
      assert.match(error.message, /GraphQL error/);
      assert.equal(error.message.includes("private-email"), false);
      return true;
    });
  });
}
for (
  const body of ["<html>proxy</html>", [], null, {}, { data: null }, { data: [] }, {
    data: {},
    errors: {},
  }]
) {
  test(`reject malformed response ${JSON.stringify(body)}`, async () => {
    const { ctx } = mockCtx([{ body }]);
    await assert.rejects(() => query(ctx, "{ viewer { id } }"));
  });
}
test("HTTP errors fail even when carrying a data object", async () => {
  const { ctx } = mockCtx([{ status: 429, body: { data: {} } }]);
  await assert.rejects(() => query(ctx, "{ viewer { id } }"), /429/);
});
test("JSON input allows object or serialized object and rejects nonobjects", () => {
  assert.deepEqual(objectInput('{"x":null}', "variables"), { x: null });
  assert.deepEqual(objectInput(undefined, "variables"), {});
  for (const input of [null, [], "[]", "null", "{bad", 1]) {
    assert.throws(() => objectInput(input, "variables"), /variables/);
  }
});

const gateway = (status: number) => ({
  status,
  body: { title: `Error ${status}`, retryable: true, cloudflare_error: true },
});
test("a gateway 502/503/504 is retried, then the next answer is used", async () => {
  const saved = retryPolicy.delaysMs;
  retryPolicy.delaysMs = [0, 0];
  try {
    const { ctx, calls } = mockCtx([
      gateway(502),
      gateway(504),
      { body: { data: { viewer: { id: "p" } } } },
    ]);
    assert.deepEqual(await query(ctx, "{ viewer { id } }"), { viewer: { id: "p" } });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].body, calls[0].body);
  } finally {
    retryPolicy.delaysMs = saved;
  }
});
test("a gateway failure that persists names the outage, not a generic failure", async () => {
  const saved = retryPolicy.delaysMs;
  retryPolicy.delaysMs = [0, 0];
  try {
    const { ctx, calls } = mockCtx([gateway(502), gateway(503), gateway(502)]);
    await assert.rejects(
      () => query(ctx, "{ viewer { id } }"),
      /temporarily unavailable \(HTTP 502 from its gateway, 3 attempts\)/,
    );
    assert.equal(calls.length, 3);
  } finally {
    retryPolicy.delaysMs = saved;
  }
});
test("retry: false sends once; other 5xx and 429 are never retried", async () => {
  const once = mockCtx([gateway(502)]);
  await assert.rejects(
    () => query(once.ctx, "{ viewer { id } }", {}, undefined, { retry: false }),
    /temporarily unavailable \(HTTP 502 from its gateway\)/,
  );
  assert.equal(once.calls.length, 1);
  for (const status of [500, 429]) {
    const { ctx, calls } = mockCtx([{ status, body: { data: {} } }]);
    await assert.rejects(() => query(ctx, "{ viewer { id } }"), new RegExp(String(status)));
    assert.equal(calls.length, 1);
  }
});

test("a validation error names the input and clears the connection, without echoing the value", async () => {
  const bad = "2026-12-11T00:00:000Z";
  for (
    const message of [
      `Argument "where" has invalid value $where.\nIn field "purchasedAt": In field "gte": Expected type "DateTime", found "${bad}".`,
      `Variable "$where" got invalid value "${bad}" at "where.purchasedAt.gte"; Expected type "DateTime".`,
    ]
  ) {
    const { ctx } = mockCtx([{ body: { errors: [{ message, locations: [{ line: 1 }] }] } }]);
    await assert.rejects(() => query(ctx, "{ viewer { id } }"), (error: Error) => {
      assert.match(error.message, /rejected the request as invalid/);
      assert.match(error.message, /where\.purchasedAt\.gte \(expected DateTime\)/);
      assert.match(error.message, /connection is not the problem/);
      assert.doesNotMatch(error.message, /token permissions/);
      assert.equal(error.message.includes(bad), false);
      return true;
    });
  }
});

test("a field error names the response path and mentions access, not the connection", async () => {
  const { ctx } = mockCtx([{
    body: {
      data: { viewer: null },
      errors: [{
        message: "x@example.com forbidden",
        path: ["viewer", "orders", "edges", 0, "node", "fan"],
      }],
    },
  }]);
  await assert.rejects(() => query(ctx, "{ viewer { id } }"), (error: Error) => {
    assert.match(error.message, /could not return viewer\.orders\.edges\.0\.node\.fan/);
    assert.match(error.message, /token was accepted/);
    assert.equal(error.message.includes("x@example.com"), false);
    return true;
  });
});
