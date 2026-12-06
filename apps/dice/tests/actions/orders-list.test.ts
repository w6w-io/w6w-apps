import { test } from "node:test";
import assert from "node:assert/strict";
import action from "../../actions/orders-list.ts";
import { mockCtx, normalizeGql } from "../_helpers.ts";
import { connection, record } from "../fixtures.ts";

test("orders-list: returns buyer, purchased tickets, barcodes and sale breakdown by default", async () => {
  const buyer = {
    id: "buyer-1",
    firstName: "A",
    lastName: "Buyer",
    email: "buyer@example.test",
    phoneNumber: null,
    optInPartners: false,
  };
  const holder = { ...buyer, id: "holder-2", email: "holder@example.test" };
  const order = {
    id: "order-paid",
    purchasedAt: "2026-12-06T00:00:00Z",
    quantity: 2,
    salesChannel: "INTERNET",
    fullPrice: 2000,
    commission: 100,
    diceCommission: 200,
    total: 2300,
    event: { id: "event-1", name: "Show", currency: "USD" },
    fan: buyer,
    fees: [{ category: "booking", promoter: 100, dice: 200 }],
    promoCode: "SAVE",
    promoName: "Discount",
    promoDiscount: 200,
    promoType: "discount",
    tickets: [
      {
        id: "ticket-paid",
        code: "barcode-1",
        fullPrice: 2000,
        commission: 100,
        diceCommission: 200,
        total: 2300,
        claimedAt: null,
        fees: [{ category: "booking", promoter: 100, dice: 200 }],
        ticketType: { id: "type-1", name: "General Admission" },
        holder,
      },
      {
        id: "ticket-free",
        code: "barcode-2",
        fullPrice: 0,
        commission: 0,
        diceCommission: 0,
        total: 0,
        claimedAt: null,
        fees: [],
        ticketType: { id: "type-2", name: "Free RSVP" },
        holder: null,
      },
    ],
  };
  const { ctx, calls } = mockCtx([{
    body: {
      data: {
        viewer: {
          orders: {
            ...connection,
            edges: [{ node: order }],
          },
        },
      },
    },
  }]);
  const out = await action.execute({}, ctx);
  const query = normalizeGql(JSON.parse(calls[0].body!).query);
  assert.match(query, /fan \{ id firstName lastName email phoneNumber optInPartners \}/);
  assert.match(
    query,
    /fees \{ category promoter dice \} promoCode promoName promoDiscount promoType/,
  );
  assert.match(
    query,
    /tickets \{ id code fullPrice commission diceCommission total claimedAt fees \{ category promoter dice \} ticketType \{ id name \} holder \{ id firstName lastName email phoneNumber optInPartners \} \}/,
  );
  assert.deepEqual(out.rows, [order]);
  assert.equal(calls.length, 1, "ticket and customer details need no additional fetches");
});

test("orders-list: restricted tokens can request a smaller selection", async () => {
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { orders: connection } } } }]);
  await action.execute({ onlyFields: true, fields: ["id", "total"] }, ctx);
  const query = normalizeGql(JSON.parse(calls[0].body!).query);
  assert.match(query, /edges \{ node \{ id total \} \}/);
  assert.doesNotMatch(query, /\b(fan|tickets|fees)\b/);
});

test("orders-list: fetches a bounded page, binds filters and forwards cursor", async () => {
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { orders: connection } } } }]);
  const out = await action.execute({
    first: 10,
    after: "opaque",
    ...{ "eventId": "event-1", "purchasedAfter": "2026-11-05T00:00:00Z" },
  }, ctx);
  assert.deepEqual(out.rows, [record]);
  const body = JSON.parse(calls[0].body!);
  assert.match(body.query, /orders\(first: \$first, after: \$after, where: \$where\)/);
  assert.match(body.query, /\$where: OrderWhereInput/);
  assert.deepEqual(body.variables, {
    first: 10,
    after: "opaque",
    ...{
      "where": { "eventId": { "eq": "event-1" }, "purchasedAt": { "gte": "2026-11-05T00:00:00Z" } },
    },
  });
  assert.equal(calls.length, 1);
});

test("orders-list: event ID arrays combine with optional purchase dates on the server", async () => {
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { orders: connection } } } }]);
  await action.execute({
    eventIds: ["event-1", "event-2", "event-1"],
    purchasedAfter: "2026-12-05T00:00:00Z",
    purchasedBefore: "2026-12-07T00:00:00Z",
    after: "orders-cursor",
  }, ctx);
  const body = JSON.parse(calls[0].body!);
  assert.deepEqual(body.variables, {
    first: 50,
    after: "orders-cursor",
    where: {
      eventId: { in: ["event-1", "event-2"] },
      purchasedAt: { gte: "2026-12-05T00:00:00Z", lt: "2026-12-07T00:00:00Z" },
    },
  });
  assert.doesNotMatch(body.query, /event-1|event-2|2026-12/);
  assert.equal(calls.length, 1);
  const param = action.params!.find((p) => p.key === "eventIds")!;
  assert.equal(param.type, "array");
  assert.deepEqual(param.item, { type: "string", placeholder: "DICE GraphQL event ID" });
  for (const key of ["eventIds", "purchasedAfter", "purchasedBefore"]) {
    assert.ok(!action.params!.find((p) => p.key === key)!.required, key);
  }
});

test("orders-list: event IDs and purchase boundaries can be omitted independently", async () => {
  for (
    const [input, where] of [
      [{}, undefined],
      [{ eventIds: [], purchasedAfter: null, purchasedBefore: "" }, undefined],
      [{ eventIds: ["event-1"] }, { eventId: { eq: "event-1" } }],
      [{ purchasedAfter: "2026-12-05T00:00:00Z" }, {
        purchasedAt: { gte: "2026-12-05T00:00:00Z" },
      }],
      [{ purchasedBefore: "2026-12-07T00:00:00Z" }, {
        purchasedAt: { lt: "2026-12-07T00:00:00Z" },
      }],
    ] as const
  ) {
    const { ctx, calls } = mockCtx([{ body: { data: { viewer: { orders: connection } } } }]);
    await action.execute(input, ctx);
    assert.deepEqual(JSON.parse(calls[0].body!).variables, {
      first: 50,
      ...(where ? { where } : {}),
    });
  }
});

test("orders-list: invalid event ID arrays and conflicting event filters fail before fetching", async () => {
  const { ctx, calls } = mockCtx();
  for (const eventIds of [[null], [1], [""]]) {
    await assert.rejects(
      async () => await action.execute({ eventIds }, ctx),
      /eventIds must be a string/,
    );
  }
  await assert.rejects(
    async () => await action.execute({ eventIds: ["event-1"], eventId: "event-2" }, ctx),
    /duplicates/,
  );
  await assert.rejects(
    async () =>
      await action.execute({
        eventIds: ["event-1", "event-2"],
        where: { eventId: { eq: "event-3" } },
      }, ctx),
    /duplicates/,
  );
  assert.equal(calls.length, 0);
});

test("orders-list: defaults page size and preserves native where", async () => {
  const { ctx, calls } = mockCtx([{ body: { data: { viewer: { orders: connection } } } }]);
  await action.execute({ where: JSON.stringify({ "id": { "eq": "row-1" } }) }, ctx);
  assert.deepEqual(JSON.parse(calls[0].body!).variables, {
    first: 50,
    where: { "id": { "eq": "row-1" } },
  });
});
test("orders-list: invalid pagination and filters fail before network", async () => {
  const { ctx, calls } = mockCtx();
  for (const first of [0, -1, 501, 1.5, "2"]) {
    await assert.rejects(async () => await action.execute({ first }, ctx), /first/);
  }
  await assert.rejects(async () => await action.execute({ where: [] }, ctx), /where/);
  assert.equal(calls.length, 0);
});
test("orders-list: inaccessible resource is not an empty success", async () => {
  const { ctx } = mockCtx([{ body: { data: { viewer: { orders: null } } } }]);
  await assert.rejects(async () => await action.execute({}, ctx), /connection/);
});

test("orders-list: conflicting filters are refused", async () => {
  const { ctx } = mockCtx();
  await assert.rejects(
    async () =>
      await action.execute({
        ...{ "eventId": "event-1", "purchasedAfter": "2026-11-05T00:00:00Z" },
        where: { "eventId": { "eq": "event-1" }, "purchasedAt": { "gte": "2026-11-05T00:00:00Z" } },
      }, ctx),
    /duplicates/,
  );
});
