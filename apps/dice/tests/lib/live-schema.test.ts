import { test } from "node:test";
import assert from "node:assert/strict";
import app from "../../index.ts";
import orders from "../../actions/orders-list.ts";
import { fieldOptions } from "../../lib/fields.ts";
import { liveSchema } from "../../lib/live-schema.ts";
import { mockCtx, normalizeGql } from "../_helpers.ts";
import { schemaResponse } from "../fixtures.ts";

const input = {
  reason: "init" as const,
  form: {},
  fields: ["fields"],
  unresolved: [],
};

function changedSchema() {
  const body = structuredClone(schemaResponse);
  body.data.__schema.types.find((t) => t.name === "Ticket")!.fields.push(
    {
      name: "externalReference",
      description: "A field newly exposed by DICE",
      args: [],
      type: { kind: "NON_NULL", name: null, ofType: { kind: "SCALAR", name: "String" } },
    } as unknown as typeof body.data.__schema.types[number]["fields"][number],
  );
  return body;
}

test("field discovery: reads DICE metadata and offers new nested fields and descriptions", async () => {
  const { ctx, calls } = mockCtx([{ body: changedSchema() }]);
  const result = await orders.resolveFields!(input, ctx);
  const options = result.fields.fields.options!;
  assert.ok(options.some((o) => o.value === "fan.email" && o.label === "Buyer › Email"));
  assert.ok(options.some((o) => o.value === "tickets.code" && o.label === "Tickets › Barcode"));
  assert.ok(options.some((o) => o.value === "tickets.ticketType.name"));
  assert.ok(options.some((o) =>
    o.value === "tickets.externalReference" &&
    o.description === "A field newly exposed by DICE"
  ));
  assert.equal(calls.length, 1);
  const request = JSON.parse(calls[0].body!);
  assert.match(request.query, /__schema/);
  assert.doesNotMatch(request.query, /viewer\s*\{/);
  assert.equal(calls[0].url, "https://partners-endpoint.dice.fm/graphql");
  assert.equal(calls[0].headers.authorization, undefined, "the host supplies credentials");
});

test("field discovery: blocked introspection falls back without leaking upstream messages", async () => {
  const { ctx, calls, logs } = mockCtx([{
    body: {
      errors: [{ message: "private upstream details" }],
    },
  }]);
  const result = await orders.resolveFields!(input, ctx);
  assert.ok(result.fields.fields.options!.some((o) => o.value === "tickets.code"));
  assert.match(result.fields.fields.options![0].description!, /bundled DICE schema/);
  assert.equal(calls.length, 1);
  assert.equal(logs[0].level, "warn");
  assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(logs), /private upstream details/);
  assert.ok(!result.fields.fields.options!.some((o) => o.value === "tickets.externalReference"));
});

test("field discovery: skips the network when the host requested another field", async () => {
  const { ctx, calls } = mockCtx();
  assert.deepEqual(await orders.resolveFields!({ ...input, fields: ["eventId"] }, ctx), {
    fields: {},
  });
  assert.equal(calls.length, 0);
});

test("field discovery: all field pickers on actions and triggers have a resolver", () => {
  for (const operation of [...app.actions, ...app.triggers]) {
    const picker = operation.params?.find((p) => p.key === "fields");
    if (!picker) continue;
    assert.equal((picker.options as { source: string }).source, "resolveFields", operation.key);
    assert.equal(typeof operation.resolveFields, "function", operation.key);
  }
  const only = orders.params!.find((p) => p.key === "onlyFields")!;
  assert.ok(!only.advanced, "exact selection is available in the main form");
});

test("field discovery: newly selected upstream fields are valid at execution", async () => {
  const order = { id: "order-1", tickets: [{ externalReference: "external-1" }] };
  const { ctx, calls } = mockCtx([
    { body: changedSchema() },
    {
      body: {
        data: {
          viewer: {
            orders: {
              edges: [{ node: order }],
              totalCount: 1,
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
    },
  ]);
  const result = await orders.execute({
    onlyFields: true,
    fields: ["id", "tickets.externalReference"],
  }, ctx);
  assert.deepEqual(result.rows, [order]);
  assert.equal(calls.length, 2);
  const request = normalizeGql(JSON.parse(calls[1].body!).query);
  assert.match(request, /node \{ id tickets \{ externalReference \} \}/);
  assert.doesNotMatch(request, /\b(fan|holder|fees)\b/);
});

test("field discovery: wildcard expansion includes newly exposed basic fields", async () => {
  const { ctx, calls } = mockCtx([
    { body: changedSchema() },
    {
      body: {
        data: {
          viewer: {
            orders: {
              edges: [],
              totalCount: 0,
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
    },
  ]);
  await orders.execute({ onlyFields: true, fields: ["tickets.*"] }, ctx);
  assert.match(JSON.parse(calls[1].body!).query, /externalReference/);
});

test("field discovery: existing selections still work when introspection is disabled", async () => {
  const { ctx, calls } = mockCtx([
    { body: { errors: [{ message: "disabled" }] } },
    {
      body: {
        data: {
          viewer: {
            orders: {
              edges: [],
              totalCount: 0,
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
    },
  ]);
  await orders.execute({ onlyFields: true, fields: ["fan.*"] }, ctx);
  assert.match(
    JSON.parse(calls[1].body!).query,
    /fan \{ id firstName lastName email dob phoneNumber optInPartners \}/,
  );
});

test("field discovery: unknown selections never reach an order query without schema validation", async () => {
  const { ctx, calls } = mockCtx([{ body: { errors: [{ message: "disabled" }] } }]);
  await assert.rejects(
    async () => await orders.execute({ fields: ["tickets.unknownField"] }, ctx),
    /Ticket has no field "unknownField"/,
  );
  assert.equal(calls.length, 1);
  assert.match(JSON.parse(calls[0].body!).query, /__schema/);
});

test("field discovery: malformed and incomplete introspection responses are rejected", async () => {
  for (
    const data of [
      {},
      { __schema: null },
      { __schema: { types: [] } },
      { __schema: { types: [{ kind: "OBJECT", name: "Order", fields: null }] } },
      {
        __schema: {
          types: [{
            kind: "OBJECT",
            name: "Order",
            fields: [{
              name: "tickets",
              args: [],
              type: { kind: "OBJECT", name: "MissingType" },
            }],
          }],
        },
      },
      {
        __schema: {
          types: [{
            kind: "OBJECT",
            name: "Order",
            fields: [{
              name: "bad } query",
              args: [],
              type: { kind: "SCALAR", name: "String" },
            }],
          }],
        },
      },
    ]
  ) {
    const { ctx } = mockCtx([{ body: { data } }]);
    await assert.rejects(() => liveSchema(ctx), /schema/);
  }
});

test("field discovery: required arguments and cycles are excluded from the picker", async () => {
  const body = structuredClone(schemaResponse);
  const ticket = body.data.__schema.types.find((t) => t.name === "Ticket")!;
  const original = ticket.fields.find((f) => f.name === "code")!;
  original.args = [{
    name: "token",
    defaultValue: null,
    type: { kind: "NON_NULL", name: "String" },
  }];
  const { ctx } = mockCtx([{ body }]);
  const schema = await liveSchema(ctx);
  const options = fieldOptions("Order", "", schema);
  assert.ok(!options.some((o) => o.value === "tickets.code"));
  assert.ok(!options.some((o) => o.value.startsWith("returns.order.")), "no traversal cycles");
  assert.ok(options.every((o) => String(o.value).split(".").length <= 4));
});
