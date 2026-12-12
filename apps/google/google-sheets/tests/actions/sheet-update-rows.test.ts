import { test } from "node:test";
import { assertEquals } from "../_assert.ts";
import { mockCtx } from "../_helpers.ts";
import action from "../../actions/sheet-update-rows.ts";

const SHEET = { values: [["id", "status", "owner"], ["41", "open", "ana"], ["42", "open", "bo"]] };

test("sheet-update-rows: sets only the named cells and never appends", async () => {
  const { ctx, calls } = mockCtx([{ body: SHEET }, { body: {} }]);
  const result = await action.execute({
    spreadsheetId: "ss-1",
    sheetName: "Sheet1",
    columnToMatchOn: "id",
    rows: [{ id: 42, Status: "done" }, { id: 99, status: "x" }],
  }, ctx) as Record<string, unknown>;
  assertEquals(calls.length, 2);
  assertEquals(JSON.parse(calls[1].body!).data, [{ range: "Sheet1!B3", values: [["done"]] }]);
  assertEquals(result.updatedRows, 1);
  assertEquals(result.updatedCells, 1);
  assertEquals(result.updatedRowNumbers, [3]);
  assertEquals(result.notFound, ["99"]);
});

test("sheet-update-rows: ifNotFound=error refuses before writing anything", async () => {
  const { ctx, calls } = mockCtx([{ body: SHEET }]);
  let message = "";
  try {
    await action.execute({
      spreadsheetId: "ss-1",
      sheetName: "Sheet1",
      columnToMatchOn: "id",
      rows: [{ id: "41", status: "done", newcol: 1 }, { id: "99", status: "x" }],
      ifNotFound: "error",
    }, ctx);
  } catch (e) {
    message = (e as Error).message;
  }
  assertEquals(message, 'No row has "99" under "id"; nothing was written.');
  assertEquals(calls.length, 1);
});

test("sheet-update-rows: a new field adds its header, then its cell is written", async () => {
  const { ctx, calls } = mockCtx([{ body: SHEET }, { body: {} }, { body: {} }]);
  await action.execute({
    spreadsheetId: "ss-1",
    sheetName: "Sheet1",
    columnToMatchOn: "id",
    rows: { id: "41", due: "2026-12-31" },
  }, ctx);
  assertEquals(new URL(calls[1].url).pathname, "/v4/spreadsheets/ss-1/values/Sheet1!D1");
  assertEquals(JSON.parse(calls[1].body!).values, [["due"]]);
  assertEquals(JSON.parse(calls[2].body!).data, [{ range: "Sheet1!D2", values: [["2026-12-31"]] }]);
});
