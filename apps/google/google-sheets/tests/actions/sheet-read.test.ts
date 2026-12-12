import { test } from "node:test";
import { assertEquals } from "../_assert.ts";
import { mockCtx } from "../_helpers.ts";
import action from "../../actions/sheet-read.ts";

test("sheet-read: GET values with defaults", async () => {
  const { ctx, calls } = mockCtx([{ body: { values: [["a", "b"]] } }]);
  const result = await action.execute(
    { spreadsheetId: "ss-1", range: "Sheet1!A1:B2" },
    ctx,
  );
  const url = new URL(calls[0].url);
  assertEquals(url.pathname, "/v4/spreadsheets/ss-1/values/Sheet1!A1%3AB2");
  assertEquals(url.searchParams.get("valueRenderOption"), "FORMATTED_VALUE");
  assertEquals(url.searchParams.get("majorDimension"), "ROWS");
  assertEquals(result, {
    values: [["a", "b"]],
    columns: ["a", "b"],
    rows: [],
    rowNumbers: [],
    rowCount: 0,
  });
});

test("sheet-read: forwards optional render options when provided", async () => {
  const { ctx, calls } = mockCtx([{ body: {} }]);
  await action.execute({
    spreadsheetId: "ss-1",
    range: "A:A",
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
    majorDimension: "COLUMNS",
  }, ctx);
  const url = new URL(calls[0].url);
  assertEquals(url.searchParams.get("valueRenderOption"), "UNFORMATTED_VALUE");
  assertEquals(url.searchParams.get("dateTimeRenderOption"), "SERIAL_NUMBER");
  assertEquals(url.searchParams.get("majorDimension"), "COLUMNS");
});

test("sheet-read: rows keyed by header, blank rows skipped, row numbers from the range", async () => {
  const { ctx } = mockCtx([{
    body: {
      range: "Sheet1!A1:D5",
      values: [["id", "name", "", "name"], ["1", "Ana"], [], ["2", "Bo", "x", "dup", "extra"]],
    },
  }]);
  const result = await action.execute({ spreadsheetId: "ss-1", range: "Sheet1" }, ctx) as Record<
    string,
    unknown
  >;
  assertEquals(result.columns, ["id", "name", "C", "name_2", "E"]);
  assertEquals(result.rows, [
    { id: "1", name: "Ana", C: "", name_2: "", E: "" },
    { id: "2", name: "Bo", C: "x", name_2: "dup", E: "extra" },
  ]);
  assertEquals(result.rowNumbers, [2, 4]);
  assertEquals(result.rowCount, 2);
});

test("sheet-read: where keeps matching rows; a range lower down numbers rows from there", async () => {
  const { ctx } = mockCtx([{
    body: {
      range: "Data!B10:C13",
      values: [["Email", "Plan"], ["a@x", "free"], ["b@x", "pro"], ["c@x", "pro"]],
    },
  }]);
  const result = await action.execute({
    spreadsheetId: "ss-1",
    range: "Data!B10:C",
    where: '{ "plan": "pro" }',
  }, ctx) as Record<string, unknown>;
  assertEquals(result.rows, [{ Email: "b@x", Plan: "pro" }, { Email: "c@x", Plan: "pro" }]);
  assertEquals(result.rowNumbers, [12, 13]);
});

test("sheet-read: header off names columns by letter; an unknown filter column is refused", async () => {
  const { ctx } = mockCtx([{ body: { range: "S!C1:D2", values: [["x", 1], ["y", 2]] } }]);
  const result = await action.execute(
    { spreadsheetId: "ss-1", range: "S!C1:D2", header: false },
    ctx,
  ) as Record<string, unknown>;
  assertEquals(result.columns, ["C", "D"]);
  assertEquals(result.rows, [{ C: "x", D: 1 }, { C: "y", D: 2 }]);
  assertEquals(result.rowNumbers, [1, 2]);

  const bad = mockCtx([{ body: { values: [["id"], ["1"]] } }]);
  let message = "";
  try {
    await action.execute({ spreadsheetId: "ss-1", range: "S", where: { nope: 1 } }, bad.ctx);
  } catch (e) {
    message = (e as Error).message;
  }
  assertEquals(message.startsWith('Filter column "nope" is not a header in row 1'), true);
});
