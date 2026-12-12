import type { ActionDefinition } from "@w6w/types";
import { GoogleSheetsClient } from "../lib/client.ts";
import { SPREADSHEET_ID } from "../lib/params.ts";
import { type Cell, gridToTable } from "../lib/table.ts";

interface Input {
  spreadsheetId: string;
  range: string;
  /** `FORMATTED_VALUE` | `UNFORMATTED_VALUE` | `FORMULA`. Defaults to `FORMATTED_VALUE`. */
  valueRenderOption?: string;
  /** `SERIAL_NUMBER` | `FORMATTED_STRING`. */
  dateTimeRenderOption?: string;
  /** `ROWS` (default) or `COLUMNS`. */
  majorDimension?: string;
  /** The range's first row names the columns (default). Off: columns are named by letter. */
  header?: boolean;
  /** Keep only rows whose named columns equal these values, e.g. `{ "id": "42" }`. */
  where?: unknown;
}

interface ValueRange {
  range?: string;
  majorDimension?: string;
  values?: Cell[][];
}

/**
 * Read cell values from an A1-notation range. Besides Google's own `values` grid (kept as it is for
 * callers and the row triggers), the result carries the rows keyed by header: `columns`, `rows`
 * and each row's sheet `rowNumbers`. `{ columns, rows }` is a CSV table, so the output can be
 * mapped straight into a CSV step, and `rows` into anything that takes a list of objects.
 */
const sheetRead: ActionDefinition<Input> = {
  key: "sheet-read",
  type: "read",
  resource: "sheet",
  title: "Read Rows",
  description:
    "Read a range as rows keyed by column header (plus the raw grid). Optionally keep only rows matching column values.",
  params: [
    SPREADSHEET_ID,
    {
      key: "range",
      label: "Range (A1)",
      type: "string",
      required: true,
      placeholder: "Sheet1",
      hint: "A tab name reads the whole tab; `Sheet1!A1:D100` reads part of it.",
    },
    {
      key: "header",
      label: "First row is headers",
      type: "boolean",
      default: true,
      hint: "Use the range's first row as the column names. Off names columns by letter (A, B, …).",
    },
    {
      key: "where",
      label: "Only rows where",
      type: "json",
      hint:
        'Keep rows whose columns equal these values (compared as text), e.g. `{ "id": "42" }` or `{ "status": "open", "owner": "ana" }`.',
    },
    {
      key: "valueRenderOption",
      label: "Value Render Option",
      type: "select",
      options: [
        { value: "FORMATTED_VALUE", label: "Formatted value" },
        { value: "UNFORMATTED_VALUE", label: "Unformatted value" },
        { value: "FORMULA", label: "Formula" },
      ],
      default: "FORMATTED_VALUE",
    },
    {
      key: "dateTimeRenderOption",
      label: "Date/Time Render Option",
      type: "select",
      options: [
        { value: "SERIAL_NUMBER", label: "Serial number" },
        { value: "FORMATTED_STRING", label: "Formatted string" },
      ],
    },
    {
      key: "majorDimension",
      label: "Major Dimension",
      type: "select",
      options: [
        { value: "ROWS", label: "Rows" },
        { value: "COLUMNS", label: "Columns" },
      ],
      default: "ROWS",
    },
  ],

  output: [
    { key: "rows", type: "array", label: "Rows (keyed by header)" },
    { key: "columns", type: "array", label: "Columns" },
    { key: "rowNumbers", type: "array", label: "Sheet row number of each row" },
    { key: "rowCount", type: "number", label: "Row count" },
    { key: "values", type: "array", label: "Raw values (rows × columns)" },
    { key: "range", type: "string", label: "Range read" },
  ],

  async execute(input, ctx) {
    const client = new GoogleSheetsClient(ctx);
    const majorDimension = input.majorDimension ?? "ROWS";
    const response = await client.request<ValueRange>(
      `/spreadsheets/${encodeURIComponent(input.spreadsheetId)}/values/${
        encodeURIComponent(input.range)
      }`,
      {
        query: {
          valueRenderOption: input.valueRenderOption ?? "FORMATTED_VALUE",
          dateTimeRenderOption: input.dateTimeRenderOption,
          majorDimension,
        },
      },
    );
    // Header-keyed rows only make sense when the grid is row-major.
    if (majorDimension !== "ROWS") return response;
    const table = gridToTable(response?.values ?? [], {
      header: input.header ?? true,
      range: response?.range ?? input.range,
      where: whereInput(input.where),
    });
    return { ...response, ...table, rowCount: table.rows.length };
  },
};

function whereInput(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      throw new Error('Only rows where must be a JSON object such as { "id": "42" }.');
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    throw new Error('Only rows where must be an object such as { "id": "42" }.');
  }
  return v as Record<string, unknown>;
}

export default sheetRead;
