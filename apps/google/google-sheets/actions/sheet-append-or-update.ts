import type { ActionDefinition } from "@w6w/types";
import { SPREADSHEET_ID } from "../lib/params.ts";
import {
  EXTRA_FIELDS,
  HEADER_ROW,
  MATCH_COLUMN,
  SHEET_NAME,
  VALUE_INPUT_OPTION,
  type WriteInput,
  writeRows,
} from "../lib/table.ts";

export { columnLetter, matchColumn, normalizeRows } from "../lib/table.ts";

/**
 * Upsert rows by a header-name match column (see `writeRows`): a row whose match value is already
 * in the column updates those sheet rows, writing only the fields it carries; any other row is
 * appended under the headers.
 */
const sheetAppendOrUpdate: ActionDefinition<WriteInput & { columnToMatchOn: string }> = {
  key: "sheet-append-or-update",
  type: "perform",
  resource: "sheet",
  title: "Append or Update Row",
  description:
    "Upsert rows by a column such as id or email: update the matching rows (only the fields given), append the rest.",
  idempotent: true,
  params: [
    SPREADSHEET_ID,
    SHEET_NAME,
    MATCH_COLUMN,
    {
      key: "rows",
      label: "Rows",
      type: "json",
      required: true,
      hint:
        "Array of `{ header: value }` objects. On an update only the headers given are written; on an append the others stay blank.",
    },
    HEADER_ROW,
    EXTRA_FIELDS,
    VALUE_INPUT_OPTION,
  ],
  output: [
    { key: "updatedCount", type: "number", label: "Rows updated" },
    { key: "appendedCount", type: "number", label: "Rows appended" },
    { key: "updatedCells", type: "number", label: "Cells updated" },
    { key: "updatedRowNumbers", type: "array", label: "Updated row numbers" },
  ],

  async execute(input, ctx) {
    const r = await writeRows(ctx, input, "append");
    return {
      updatedCount: r.updatedRows,
      appendedCount: r.appendedRows,
      updatedCells: r.updatedCells,
      updatedRowNumbers: r.updatedRowNumbers,
      updated: r.updated,
      appended: r.appended,
    };
  },
};

export default sheetAppendOrUpdate;
