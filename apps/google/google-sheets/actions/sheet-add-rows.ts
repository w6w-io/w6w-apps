import type { ActionDefinition } from "@w6w/types";
import { SPREADSHEET_ID } from "../lib/params.ts";
import {
  EXTRA_FIELDS,
  HEADER_ROW,
  SHEET_NAME,
  VALUE_INPUT_OPTION,
  type WriteInput,
  writeRows,
} from "../lib/table.ts";

/**
 * Append rows given as `{ header: value }` objects: each value lands under its header, whatever
 * the column order, and a header the sheet lacks is added (or ignored).
 */
const sheetAddRows: ActionDefinition<WriteInput> = {
  key: "sheet-add-rows",
  type: "perform",
  resource: "sheet",
  title: "Add Rows by Header",
  description:
    "Append rows as objects keyed by column header. Values land under their headers; missing headers stay blank.",
  idempotent: false,
  params: [
    SPREADSHEET_ID,
    SHEET_NAME,
    {
      key: "rows",
      label: "Rows",
      type: "json",
      required: true,
      hint:
        'One object or an array of objects keyed by header, e.g. `[{ "name": "Ana", "email": "ana@x.io" }]`. Usually the rows of an earlier step.',
    },
    HEADER_ROW,
    EXTRA_FIELDS,
    VALUE_INPUT_OPTION,
  ],
  output: [{ key: "appendedRows", type: "number", label: "Rows added" }],

  async execute(input, ctx) {
    const r = await writeRows(ctx, { ...input, columnToMatchOn: undefined }, "append");
    return { appendedRows: r.appendedRows, appended: r.appended };
  },
};

export default sheetAddRows;
