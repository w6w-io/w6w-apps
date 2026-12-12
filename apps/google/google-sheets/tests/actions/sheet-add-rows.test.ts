import { test } from "node:test";
import { assertEquals } from "../_assert.ts";
import { mockCtx } from "../_helpers.ts";
import action from "../../actions/sheet-add-rows.ts";

test("sheet-add-rows: values land under their headers whatever the key order", async () => {
  const { ctx, calls } = mockCtx([
    { body: { values: [["name", "email", "plan"], ["Ana", "a@x", "free"]] } },
    { body: { updates: { updatedRows: 2 } } },
  ]);
  const result = await action.execute({
    spreadsheetId: "ss-1",
    sheetName: "Sheet1",
    rows: [{ plan: "pro", Name: "Bo" }, { email: "c@x", name: "Cy", tags: ["a", "b"] }],
    extraFields: "ignore",
  }, ctx) as Record<string, unknown>;
  assertEquals(calls.length, 2);
  assertEquals(new URL(calls[1].url).pathname, "/v4/spreadsheets/ss-1/values/Sheet1!A%3AA:append");
  assertEquals(JSON.parse(calls[1].body!).values, [["Bo", "", "pro"], ["Cy", "c@x", ""]]);
  assertEquals(result.appendedRows, 2);
});

test("sheet-add-rows: rows match no column, even if one is named like a header", async () => {
  const { ctx, calls } = mockCtx([
    { body: { values: [["id"], ["1"]] } },
    { body: {} },
  ]);
  await action.execute({ spreadsheetId: "ss-1", sheetName: "Sheet1", rows: [{ id: "1" }] }, ctx);
  assertEquals(JSON.parse(calls[1].body!).values, [["1"]]);
});
