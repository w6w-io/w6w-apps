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

interface Input extends WriteInput {
  columnToMatchOn: string;
  /** `skip` (default): report unmatched rows in `notFound`. `error`: fail before writing. */
  ifNotFound?: string;
}

/**
 * Update rows found by a column value, by header name: `{ "id": 42, "status": "done" }` sets the
 * status cell of every row whose id is 42 and leaves the rest of the row alone. Never appends.
 */
const sheetUpdateRows: ActionDefinition<Input> = {
  key: "sheet-update-rows",
  type: "perform",
  resource: "sheet",
  title: "Update Rows by Column",
  description:
    "Find rows by a column such as id and set values by header name. Only the given cells change; nothing is appended.",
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
        'One object or an array, each with the match column and the headers to set, e.g. `{ "id": 42, "status": "done" }`. Other cells keep their values.',
    },
    {
      key: "ifNotFound",
      label: "When no row matches",
      type: "select",
      options: [
        { value: "skip", label: "Skip it (listed in Not found)" },
        { value: "error", label: "Fail the step, writing nothing" },
      ],
      default: "skip",
    },
    HEADER_ROW,
    EXTRA_FIELDS,
    VALUE_INPUT_OPTION,
  ],
  output: [
    { key: "updatedRows", type: "number", label: "Rows updated" },
    { key: "updatedCells", type: "number", label: "Cells updated" },
    { key: "updatedRowNumbers", type: "array", label: "Updated row numbers" },
    { key: "notFound", type: "array", label: "Not found (match values)" },
  ],

  async execute(input, ctx) {
    const r = await writeRows(ctx, input, input.ifNotFound === "error" ? "error" : "skip");
    return {
      updatedRows: r.updatedRows,
      updatedCells: r.updatedCells,
      updatedRowNumbers: r.updatedRowNumbers,
      notFound: r.notFound,
      updated: r.updated,
    };
  },
};

export default sheetUpdateRows;
