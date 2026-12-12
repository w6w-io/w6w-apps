/**
 * Header-keyed rows over a Sheets values grid: the read side (grid → `{ columns, rows }`) and the
 * write side (objects keyed by header → cell writes), shared by Read Rows, Add Rows, Update Rows,
 * Append or Update Row and the row triggers.
 */
import type { ParamDefinition } from "@w6w/types";
import { GoogleSheetsClient } from "./client.ts";

export type Cell = unknown;

export function blank(c: Cell): boolean {
  return c === undefined || c === null || c === "";
}

/** 0-based column index → A1 letters (0 → A, 25 → Z, 26 → AA). */
export function columnLetter(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

/** A1 letters → 0-based column index (A → 0, AA → 26). */
function letterIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Header names, made unique and non-empty: a blank header is named by its column letter, a repeat
 * gets `_2`, `_3`. `offset` is the 0-based column the row starts at, for the letters.
 */
export function headerNames(row: Cell[], offset = 0): string[] {
  const seen = new Set<string>();
  return row.map((cell, i) => {
    const base = blank(cell) ? columnLetter(offset + i) : String(cell);
    let name = base;
    for (let n = 2; seen.has(name); n++) name = `${base}_${n}`;
    seen.add(name);
    return name;
  });
}

/** A tab name as it must appear in A1 notation: quoted unless it is a plain identifier. */
export function sheetRef(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
}

/** Where a returned range starts: `Sheet1!C5:F9` → row 5, column 2 (0-based). */
export function rangeStart(range: unknown): { row: number; column: number } {
  const m = typeof range === "string" ? /!\$?([A-Za-z]+)?\$?(\d+)?/.exec(range) : null;
  return {
    row: m?.[2] ? Number(m[2]) : 1,
    column: m?.[1] ? letterIndex(m[1]) : 0,
  };
}

const norm = (k: string) => k.trim().toLowerCase();

/**
 * A column's 0-based index in `headers`, or -1. In order: the exact header text; the same ignoring
 * case and surrounding spaces; a column letter (`A`, `c`, `AA`) when it lands on a header. A header
 * literally named like a letter (`A`) wins over the letter, since it is checked first.
 */
export function matchColumn(headers: readonly string[], column: string): number {
  const exact = headers.indexOf(column);
  if (exact !== -1) return exact;
  const want = norm(column);
  const loose = headers.findIndex((h) => norm(String(h ?? "")) === want);
  if (loose !== -1) return loose;
  if (/^[a-z]{1,3}$/.test(want)) {
    const idx = letterIndex(want);
    if (idx < headers.length && String(headers[idx] ?? "").trim() !== "") return idx;
  }
  return -1;
}

function unknownColumn(label: string, column: string, headers: string[], headerRow: number) {
  const found = headers.filter((h) => h.trim() !== "");
  return new Error(
    `${label} "${column}" is not a header in row ${headerRow}` +
      (found.length
        ? ` (headers found: ${found.map((h) => `"${h}"`).join(", ")})`
        : " (that row is empty: set Header Row to the row holding the column names)") +
      ", nor a column letter like A.",
  );
}

/** Cell text for comparing a match value: Sheets returns formatted text, inputs may be numbers. */
const matchText = (v: unknown) => (v === undefined || v === null ? "" : String(v).trim());

export interface Table {
  columns: string[];
  rows: Record<string, Cell>[];
  /** The sheet row number of each entry in `rows`. */
  rowNumbers: number[];
}

/**
 * Turn a values grid into rows keyed by header. The grid's first row holds the headers when
 * `header` is set; otherwise columns are named by letter. Fully blank rows are skipped, a missing
 * cell reads as "", and a cell past the last header gets its column letter as a new column.
 * `where` keeps only rows whose named columns equal the given values (compared as trimmed text).
 */
export function gridToTable(
  grid: Cell[][],
  opts: { header?: boolean; range?: unknown; where?: Record<string, unknown> } = {},
): Table {
  const header = opts.header ?? true;
  const start = rangeStart(opts.range);
  const width = Math.max(0, ...grid.map((r) => r?.length ?? 0));
  const named = header ? headerNames(grid[0] ?? [], start.column) : [];
  const columns = [...named];
  for (let c = columns.length; c < width; c++) {
    let name = columnLetter(start.column + c);
    while (columns.includes(name)) name = `${name}_${c}`;
    columns.push(name);
  }
  const where = Object.entries(opts.where ?? {}).map(([key, value]) => {
    const at = matchColumn(columns, key);
    if (at === -1) throw unknownColumn("Filter column", key, named, start.row);
    return [at, matchText(value)] as const;
  });
  const out: Table = { columns, rows: [], rowNumbers: [] };
  for (let i = header ? 1 : 0; i < grid.length; i++) {
    const raw = grid[i] ?? [];
    if (raw.every(blank)) continue;
    if (!where.every(([at, want]) => matchText(raw[at]) === want)) continue;
    out.rows.push(Object.fromEntries(columns.map((c, j) => [c, blank(raw[j]) ? "" : raw[j]])));
    out.rowNumbers.push(start.row + i);
  }
  return out;
}

/**
 * The `rows` input as plain objects. Accepted: an array of objects; a single object; a JSON string
 * of either; an array whose items are JSON strings of objects (what a quoted `"{{ … }}"` inside a
 * JSON array yields). Anything else is refused by row number, so nothing is written as blanks.
 */
export function normalizeRows(rows: unknown): Record<string, unknown>[] {
  const parse = (v: unknown): unknown => {
    if (typeof v !== "string") return v;
    const t = v.trim();
    if (!t.startsWith("{") && !t.startsWith("[")) return v;
    try {
      return JSON.parse(t);
    } catch {
      return v;
    }
  };
  const top = parse(rows);
  const list = Array.isArray(top) ? top : [top];
  const out: Record<string, unknown>[] = [];
  list.forEach((item, i) => {
    const v = parse(item);
    const items = Array.isArray(v) ? v : [v];
    for (const row of items) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        const shown = typeof row === "string" ? `"${row.slice(0, 60)}"` : JSON.stringify(row);
        throw new Error(
          `Row ${i + 1} is not an object of { header: value } (got ${shown}). ` +
            "Map Rows to an object or an array of objects whose keys are the sheet's headers.",
        );
      }
      if (Object.keys(row).length === 0) {
        throw new Error(`Row ${i + 1} is an empty object: it has no fields to write.`);
      }
      out.push(row as Record<string, unknown>);
    }
  });
  if (out.length === 0) throw new Error("Rows is empty: there is nothing to write.");
  return out;
}

// ---------------------------------------------------------------------------------------------
// Params shared by the header-keyed write actions
// ---------------------------------------------------------------------------------------------

export const SHEET_NAME: ParamDefinition = {
  key: "sheetName",
  label: "Sheet Name",
  type: "string",
  required: true,
  placeholder: "Sheet1",
  hint: "The tab's name, as shown at the bottom of the spreadsheet.",
};

export const HEADER_ROW: ParamDefinition = {
  key: "headerRow",
  label: "Header Row",
  type: "number",
  default: 1,
  hint: "The row holding the column names.",
};

export const EXTRA_FIELDS: ParamDefinition = {
  key: "extraFields",
  label: "Fields with no column",
  type: "select",
  options: [
    { value: "add", label: "Add as new columns" },
    { value: "ignore", label: "Ignore" },
  ],
  default: "add",
  hint: "A field whose name is not a header yet. An empty sheet takes its headers from the rows.",
};

export const VALUE_INPUT_OPTION: ParamDefinition = {
  key: "valueInputOption",
  label: "Value Input Option",
  type: "select",
  options: [
    { value: "USER_ENTERED", label: "User entered" },
    { value: "RAW", label: "Raw" },
  ],
  default: "USER_ENTERED",
};

export const MATCH_COLUMN: ParamDefinition = {
  key: "columnToMatchOn",
  label: "Column to match on",
  type: "string",
  required: true,
  hint:
    "The column's header as written in the header row (e.g. `id` or `email`), or its letter (e.g. `C`). Each row's value under that header picks the sheet rows to change.",
};

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

export interface WriteInput {
  spreadsheetId: string;
  sheetName: string;
  rows: unknown;
  headerRow?: number;
  extraFields?: string;
  valueInputOption?: string;
  columnToMatchOn?: string;
}

export interface WriteResult {
  /** Sheet rows changed by a match (each counted once per input row that matched it). */
  updatedRows: number;
  updatedCells: number;
  /** Sheet row numbers that were updated, in order. */
  updatedRowNumbers: number[];
  appendedRows: number;
  /** Match values of input rows that matched no sheet row and were not appended. */
  notFound: string[];
  /** Google's replies, for callers who need ranges. */
  updated: unknown;
  appended: unknown;
}

/**
 * Write header-keyed rows into a tab.
 *
 *   1. Read the tab once (`values.get`) for its headers and existing rows.
 *   2. Find every field that has no column; unless `extraFields` is `ignore`, add those as new
 *      headers (one write) so no value is silently dropped. An empty tab gets its header row this way.
 *   3. With a match column, each input row updates EVERY sheet row whose cell in that column
 *      equals its value (trimmed text), writing only the cells for the fields it carries: the
 *      other cells, formulas included, are not touched. All those cells go in one
 *      `values:batchUpdate`. A row matching nothing is appended, skipped or refused (`ifNotFound`).
 *      Without a match column every row is appended.
 *   4. Appended rows go in one `values.append`, laid out under the headers.
 *
 * Refusals (unknown match column, `ifNotFound: "error"`) happen before anything is written.
 */
export async function writeRows(
  ctx: ConstructorParameters<typeof GoogleSheetsClient>[0],
  input: WriteInput,
  ifNotFound: "append" | "skip" | "error",
): Promise<WriteResult> {
  const client = new GoogleSheetsClient(ctx);
  const valueInputOption = input.valueInputOption ?? "USER_ENTERED";
  const headerRow = input.headerRow ?? 1;
  const tab = sheetRef(input.sheetName);
  const spreadsheet = encodeURIComponent(input.spreadsheetId);
  const valuesUrl = (range: string) =>
    `/spreadsheets/${spreadsheet}/values/${encodeURIComponent(range)}`;

  const existing = await client.request<{ values?: string[][] }>(valuesUrl(tab), {
    query: { valueRenderOption: "FORMATTED_VALUE" },
  });
  const grid = existing.values ?? [];
  const inputRows = normalizeRows(input.rows);
  const headers = [...(grid[headerRow - 1] ?? [])].map((h) => String(h ?? ""));

  // Fields with no column yet: planned now, written after every refusal has had its chance.
  const added: string[] = [];
  let addAt = headers.length;
  if ((input.extraFields ?? "add") !== "ignore") {
    const known = new Set(headers.map(norm).filter((h) => h !== ""));
    for (const row of inputRows) {
      for (const k of Object.keys(row)) {
        if (norm(k) === "" || known.has(norm(k))) continue;
        known.add(norm(k));
        added.push(k);
      }
    }
    if (added.length) {
      // Trailing blank header cells are reused before the row grows.
      while (headers.length && headers[headers.length - 1].trim() === "") headers.pop();
      addAt = headers.length;
      headers.push(...added);
    }
  }

  /** A row's value for a header: the exact key, else the key equal ignoring case and spaces. */
  const valueOf = (row: Record<string, unknown>, header: string): unknown => {
    if (header in row) return row[header];
    const k = Object.keys(row).find((key) => norm(key) === norm(header) && norm(header) !== "");
    return k === undefined ? undefined : row[k];
  };
  const cell = (v: unknown): unknown =>
    v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : v;

  const toAppend: unknown[][] = [];
  const data: { range: string; values: unknown[][] }[] = [];
  const updatedRowNumbers: number[] = [];
  const notFound: string[] = [];

  if (input.columnToMatchOn === undefined || input.columnToMatchOn === "") {
    for (const row of inputRows) toAppend.push(headers.map((h) => cell(valueOf(row, h))));
  } else {
    const matchIdx = matchColumn(headers, input.columnToMatchOn);
    if (matchIdx === -1) {
      throw unknownColumn("Column to match on", input.columnToMatchOn, headers, headerRow);
    }
    const matchHeader = headers[matchIdx];
    // Index the data rows below the header by their match-column text.
    const byValue = new Map<string, number[]>();
    for (let r = headerRow; r < grid.length; r++) {
      const v = matchText(grid[r]?.[matchIdx]);
      if (v !== "") byValue.set(v, [...(byValue.get(v) ?? []), r + 1]);
    }
    for (const row of inputRows) {
      const want = matchText(valueOf(row, matchHeader));
      // A row with no match value can only be new: never "update" the blank-keyed rows.
      const hits = want === "" ? undefined : byValue.get(want);
      if (!hits) {
        if (ifNotFound === "append") toAppend.push(headers.map((h) => cell(valueOf(row, h))));
        else notFound.push(want);
        continue;
      }
      for (const sheetRow of hits) {
        updatedRowNumbers.push(sheetRow);
        headers.forEach((h, c) => {
          if (c === matchIdx) return;
          const v = valueOf(row, h);
          if (v === undefined) return;
          data.push({ range: `${tab}!${columnLetter(c)}${sheetRow}`, values: [[cell(v)]] });
        });
      }
    }
    if (ifNotFound === "error" && notFound.length) {
      throw new Error(
        `No row has ${
          notFound.map((v) => JSON.stringify(v)).slice(0, 5).join(", ")
        } under "${matchHeader}"${
          notFound.length > 5 ? ` (and ${notFound.length - 5} more)` : ""
        }; nothing was written.`,
      );
    }
  }

  if (added.length) {
    const range = `${tab}!${columnLetter(addAt)}${headerRow}`;
    await client.request(valuesUrl(range), {
      method: "PUT",
      query: { valueInputOption: "RAW" },
      body: { range, values: [added] },
    });
  }

  let updated: unknown = null;
  if (data.length) {
    updated = await client.request(`/spreadsheets/${spreadsheet}/values:batchUpdate`, {
      method: "POST",
      body: { valueInputOption, data },
    });
  }

  let appended: unknown = null;
  if (toAppend.length) {
    const range = `${tab}!A:A`;
    appended = await client.request(`${valuesUrl(range)}:append`, {
      method: "POST",
      query: { valueInputOption, insertDataOption: "INSERT_ROWS" },
      body: { range, values: toAppend },
    });
  }

  return {
    updatedRows: updatedRowNumbers.length,
    updatedCells: data.length,
    updatedRowNumbers,
    appendedRows: toAppend.length,
    notFound,
    updated,
    appended,
  };
}
