import type { HookContext, Param, ResolveFieldsHook, ResolveFieldsOutput } from "@w6w/types";
import { type FieldDef, type ObjectType, SCHEMA, type Schema } from "./schema.ts";
import { liveSchema } from "./live-schema.ts";

/**
 * Caller-chosen GraphQL selections. A caller writes the fields they want as a selection set
 * (`images { type url } venues { city }`), which is parsed, checked field by field against the
 * DICE schema in ./schema.ts, merged with the action's default fields and printed back out.
 * The printed text — never the caller's raw input — goes into the document, so nothing but
 * schema fields and literal arguments reaches DICE: no variables, aliases, fragments,
 * directives or operations.
 */

const MAX_LENGTH = 10_000;
const MAX_DEPTH = 8;
const MAX_FIELDS = 400;

interface FieldNode {
  name: string;
  /** Printed arguments, e.g. `(first: 10)`, or "". Equal text means equal arguments. */
  args: string;
  children?: Selection;
}
type Selection = Map<string, FieldNode>;

type Token = { kind: "name" | "punct" | "number" | "string"; text: string; at: number };

const PUNCT = new Set(["{", "}", "(", ")", ":", "[", "]"]);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/[\s,﻿]/.test(ch)) {
      i++;
    } else if (ch === "#") {
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") i++;
    } else if (PUNCT.has(ch)) {
      tokens.push({ kind: "punct", text: ch, at: i++ });
    } else if (/[_A-Za-z]/.test(ch)) {
      const m = /^[_A-Za-z][_0-9A-Za-z]*/.exec(source.slice(i))!;
      tokens.push({ kind: "name", text: m[0], at: i });
      i += m[0].length;
    } else if (/[-0-9]/.test(ch)) {
      const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?![_A-Za-z0-9.])/.exec(
        source.slice(i),
      );
      if (!m) throw new Error(`Fields: invalid number at position ${i + 1}.`);
      tokens.push({ kind: "number", text: m[0], at: i });
      i += m[0].length;
    } else if (ch === '"') {
      if (source.startsWith('"""', i)) throw new Error("Fields: block strings are not supported.");
      const m = /^"(?:[^"\\\n\r]|\\["\\/bfnrt]|\\u[0-9A-Fa-f]{4})*"/.exec(source.slice(i));
      if (!m) throw new Error(`Fields: unterminated or invalid string at position ${i + 1}.`);
      tokens.push({ kind: "string", text: m[0], at: i });
      i += m[0].length;
    } else if (ch === "$") {
      throw new Error("Fields: variables ($) are not allowed; write the value literally.");
    } else if (ch === "." && source.startsWith("...", i)) {
      throw new Error("Fields: fragments (...) are not supported; list the fields directly.");
    } else if (ch === "@") {
      throw new Error("Fields: directives (@) are not supported.");
    } else {
      throw new Error(`Fields: unexpected character "${ch}" at position ${i + 1}.`);
    }
  }
  return tokens;
}

function describeType(typeName: string, type: ObjectType): string {
  const names = [...type].map(([name, def]) =>
    def.type ? `${name}${def.args.length ? "(…)" : ""} { … }` : name
  );
  return `Fields on ${typeName}: ${names.join(", ")}.`;
}

class Parser {
  private pos = 0;
  private fieldCount = 0;
  constructor(private readonly tokens: Token[], private readonly schema: Schema) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isPunct(text: string): boolean {
    const t = this.peek();
    return t?.kind === "punct" && t.text === text;
  }

  private expect(text: string, context: string): void {
    if (!this.isPunct(text)) {
      const t = this.peek();
      throw new Error(
        `Fields: expected "${text}" ${context}` +
          (t ? `, found "${t.text}" at position ${t.at + 1}.` : ", found the end of input."),
      );
    }
    this.pos++;
  }

  /** Parse every field until `}` (nested) or the end of input (top level). */
  selection(typeName: string, depth: number, path: string): Selection {
    if (depth > MAX_DEPTH) throw new Error(`Fields: nested deeper than ${MAX_DEPTH} levels.`);
    const type = this.schema.get(typeName)!;
    const selection: Selection = new Map();
    while (this.peek() && !this.isPunct("}")) {
      const field = this.field(typeName, type, depth, path);
      merge(selection, new Map([[field.name, field]]), path);
    }
    return selection;
  }

  private field(typeName: string, type: ObjectType, depth: number, path: string): FieldNode {
    const t = this.peek()!;
    if (t.kind !== "name") {
      throw new Error(`Fields: expected a field name at position ${t.at + 1}, found "${t.text}".`);
    }
    this.pos++;
    if (++this.fieldCount > MAX_FIELDS) throw new Error(`Fields: more than ${MAX_FIELDS} fields.`);
    const name = t.text;
    const where = path ? `${path}.${name}` : name;
    if (this.isPunct(":")) throw new Error(`Fields: aliases are not supported (${where}).`);
    if (name === "__typename") return { name, args: "" };
    const def = type.get(name);
    if (!def) {
      throw new Error(
        `Fields: ${typeName} has no field "${name}". ${describeType(typeName, type)}`,
      );
    }
    let args = "";
    if (this.isPunct("(")) {
      if (!def.args.length) throw new Error(`Fields: ${where} takes no arguments.`);
      args = this.args(def.args, where);
    }
    if (!def.type) {
      if (this.isPunct("{")) throw new Error(`Fields: ${where} is a value and has no subfields.`);
      return { name, args };
    }
    const childType = this.schema.get(def.type)!;
    if (!this.isPunct("{")) {
      throw new Error(
        `Fields: ${where} is an object; choose its fields, e.g. ${name} { … }. ` +
          describeType(def.type, childType),
      );
    }
    this.pos++;
    const children = this.selection(def.type, depth + 1, where);
    this.expect("}", `to close ${where}`);
    if (!children.size) throw new Error(`Fields: ${where} { } needs at least one field.`);
    return { name, args, children };
  }

  private args(allowed: string[], where: string): string {
    this.expect("(", `after ${where}`);
    const out: string[] = [];
    const seen = new Set<string>();
    while (!this.isPunct(")")) {
      const t = this.peek();
      if (t?.kind !== "name") throw new Error(`Fields: expected an argument name in ${where}(…).`);
      this.pos++;
      if (!allowed.includes(t.text)) {
        throw new Error(
          `Fields: ${where} has no argument "${t.text}" (allowed: ${allowed.join(", ")}).`,
        );
      }
      if (seen.has(t.text)) throw new Error(`Fields: argument "${t.text}" repeated in ${where}.`);
      seen.add(t.text);
      this.expect(":", `after argument "${t.text}"`);
      out.push(`${t.text}: ${this.value(where)}`);
    }
    this.pos++;
    if (!out.length) throw new Error(`Fields: ${where}() needs at least one argument.`);
    return `(${out.join(", ")})`;
  }

  private value(where: string, depth = 0): string {
    if (depth > MAX_DEPTH) throw new Error(`Fields: argument value nested too deeply in ${where}.`);
    const t = this.peek();
    if (!t) throw new Error(`Fields: missing argument value in ${where}.`);
    this.pos++;
    if (t.kind === "number" || t.kind === "name") return t.text;
    if (t.kind === "string") return JSON.stringify(JSON.parse(t.text));
    if (t.text === "[") {
      const items: string[] = [];
      while (!this.isPunct("]")) items.push(this.value(where, depth + 1));
      this.pos++;
      return `[${items.join(", ")}]`;
    }
    if (t.text === "{") {
      const entries: string[] = [];
      while (!this.isPunct("}")) {
        const key = this.peek();
        if (key?.kind !== "name") throw new Error(`Fields: expected an input field in ${where}.`);
        this.pos++;
        this.expect(":", `after "${key.text}" in ${where}`);
        entries.push(`${key.text}: ${this.value(where, depth + 1)}`);
      }
      this.pos++;
      return `{${entries.join(", ")}}`;
    }
    throw new Error(`Fields: unexpected "${t.text}" in an argument of ${where}.`);
  }

  done(): void {
    const t = this.peek();
    if (t) throw new Error(`Fields: unexpected "${t.text}" at position ${t.at + 1}.`);
  }
}

/** Merge `extra` into `base` in place, the way GraphQL merges a field selected twice. */
function merge(base: Selection, extra: Selection, path: string): void {
  for (const [name, node] of extra) {
    const existing = base.get(name);
    if (!existing) {
      base.set(name, node);
      continue;
    }
    const where = path ? `${path}.${name}` : name;
    if (existing.args !== node.args) {
      throw new Error(`Fields: ${where} is selected twice with different arguments.`);
    }
    if (existing.children && node.children) merge(existing.children, node.children, where);
  }
}

function print(selection: Selection): string {
  return [...selection.values()].map((n) =>
    n.name + n.args + (n.children ? ` { ${print(n.children)} }` : "")
  ).join(" ");
}

function parse(typeName: string, source: string, schema: Schema = SCHEMA): Selection {
  if (source.length > MAX_LENGTH) throw new Error(`Fields: longer than ${MAX_LENGTH} characters.`);
  const parser = new Parser(tokenize(source), schema);
  const selection = parser.selection(typeName, 1, "");
  parser.done();
  return selection;
}

/**
 * The selection set for one `typeName` record: `defaults` plus the caller's `fields`, or only
 * the caller's fields when `onlyFields` is true. Throws a caller-readable error on anything the
 * schema does not have.
 */
/** A word for each camelCase part, with the acronyms DICE uses spelled out. */
const WORDS: Record<string, string> = {
  id: "ID",
  url: "URL",
  dob: "date of birth",
  ip: "IP",
  sku: "SKU",
  skus: "SKUs",
  qty: "quantity",
  datetime: "time",
};
/** Friendlier names for the records people look for by another word. */
const NAMES: Record<string, string> = {
  images: "Images (flyer)",
  artists: "Artists (lineup)",
  venues: "Venues (location)",
  holder: "Ticket holder",
  fan: "Buyer",
  code: "Barcode",
};

function humanize(name: string): string {
  if (NAMES[name]) return NAMES[name];
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(" ")
    .map((w) => WORDS[w.toLowerCase()] ?? w.toLowerCase());
  const text = words.join(" ");
  return text[0].toUpperCase() + text.slice(1);
}

/** Searchable paths through related records, bounded to four parts and without cycles.
 * Connections and fields requiring arguments stay available through Custom fields.
 */
export function fieldOptions(typeName: string, defaults = "", schema: Schema = SCHEMA) {
  const have = new Set<string>();
  const walk = (selection: Selection, prefix: string) => {
    for (const node of selection.values()) {
      const path = prefix + node.name;
      if (node.children) walk(node.children, `${path}.`);
      else have.add(path);
    }
  };
  walk(parse(typeName, defaults, schema), "");
  const options: { value: string; label: string; description?: string }[] = [];
  const visit = (type: string, prefix: string, label: string, depth: number, seen: string[]) => {
    for (const [name, def] of schema.get(type)!) {
      if (options.length >= 2000) return;
      const path = prefix + name;
      const text = label + humanize(name);
      if (def.requiredArgs?.length) continue;
      if (!def.type) {
        if (!have.has(path)) {
          options.push({ value: path, label: text, description: def.description });
        }
        continue;
      }
      if (def.type.endsWith("Connection") || seen.includes(def.type) || depth >= 3) continue;
      const before = options.length;
      visit(def.type, `${path}.`, `${text} › `, depth + 1, [...seen, def.type]);
      const scalarCount = [...schema.get(def.type)!].filter(([, d]) =>
        !d.type && !d.requiredArgs?.length
      ).length;
      if (options.length - before > 1 && scalarCount > 1 && options.length < 2000) {
        options.splice(before, 0, { value: `${path}.*`, label: `${text} › all basic fields` });
      }
    }
  };
  visit(typeName, "", "", 0, [typeName]);
  return options;
}

/** The editor caches these options for the form session, separately from action execution. */
export function fieldResolver(typeName: string): ResolveFieldsHook {
  return async (input, ctx): Promise<ResolveFieldsOutput> => {
    if (!input.fields.includes("fields")) return { fields: {} };
    let schema = SCHEMA;
    let fallback = false;
    try {
      schema = await liveSchema(ctx);
      if (!schema.has(typeName)) throw new Error("DICE did not expose the requested record type.");
    } catch {
      schema = SCHEMA;
      fallback = true;
      ctx.log("warn", "Live DICE field discovery is unavailable; using the bundled field list.");
    }
    const options = fieldOptions(typeName, "", schema);
    if (fallback) {
      for (const option of options) {
        option.description = "From the bundled DICE schema; live discovery is unavailable.";
      }
    }
    return { fields: { fields: { options } } };
  };
}

/** Picked paths (`venues.city`, `images.*`) as a GraphQL selection, checked by `parse` later. */
function pathsToSelection(typeName: string, paths: unknown[], schema: Schema): string {
  const tree = new Map<string, unknown>();
  for (const raw of paths) {
    if (typeof raw !== "string" || !/^\w+(\.\w+)*(\.\*)?$/.test(raw.trim())) {
      throw new Error(`fields: "${String(raw)}" is not a field path like venues.city.`);
    }
    let level = tree;
    let type: string | null = typeName;
    const parts = raw.trim().split(".");
    for (const [i, part] of parts.entries()) {
      if (part === "*") {
        for (const [name, def] of schema.get(type!)!) {
          if (!def.type && !def.requiredArgs?.length) level.set(name, null);
        }
        break;
      }
      const def: FieldDef | undefined = type ? schema.get(type)!.get(part) : undefined;
      if (!def) {
        throw new Error(
          `fields: ${type} has no field "${part}" (in ${raw}). ` +
            describeType(type!, schema.get(type!)!),
        );
      }
      if (def.requiredArgs?.length) {
        throw new Error(`fields: ${raw} requires arguments; use Custom fields.`);
      }
      if (!def.type && i !== parts.length - 1) {
        throw new Error(`fields: ${part} is a value and has no subfields.`);
      }
      if (i === parts.length - 1 && def.type) {
        throw new Error(`fields: ${raw} is a record; pick ${raw}.* or one of its fields.`);
      }
      if (!def.type) {
        level.set(part, null);
        break;
      }
      if (!(level.get(part) instanceof Map)) level.set(part, new Map());
      level = level.get(part) as Map<string, unknown>;
      type = def.type;
    }
  }
  const printTree = (t: Map<string, unknown>): string =>
    [...t].map(([k, v]) => (v instanceof Map ? `${k} { ${printTree(v)} }` : k)).join(" ");
  return printTree(tree);
}

/** The caller's chosen fields (picked paths plus custom GraphQL) as one selection text. */
function chosenText(typeName: string, input: FieldsInput, schema: Schema): string {
  const parts: string[] = [];
  const fields = input.fields;
  if (Array.isArray(fields)) parts.push(pathsToSelection(typeName, fields, schema));
  else if (typeof fields === "string") parts.push(fields); // GraphQL text (0.4.0 form)
  else if (fields !== undefined && fields !== null) {
    throw new Error("fields must be a list of field paths.");
  }
  const custom = input.customFields;
  if (typeof custom === "string") parts.push(custom);
  else if (custom !== undefined && custom !== null) {
    throw new Error("customFields must be a GraphQL selection string.");
  }
  return parts.join("\n");
}

export interface FieldsInput {
  fields?: unknown;
  customFields?: unknown;
  onlyFields?: unknown;
}

/** Whether the caller chose any fields at all. */
export function hasChosenFields(input: FieldsInput): boolean {
  const { fields, customFields } = input;
  return (Array.isArray(fields) && fields.length > 0) ||
    (typeof fields === "string" && fields.trim() !== "") ||
    (typeof customFields === "string" && customFields.trim() !== "");
}

/**
 * The selection set for one `typeName` record: `defaults` plus the caller's fields (picked
 * paths and custom GraphQL), or only the caller's fields when `onlyFields` is true. Throws a
 * caller-readable error on anything the schema does not have.
 */
export function selectFields(
  typeName: string,
  defaults: string,
  input: FieldsInput,
  schema: Schema = SCHEMA,
): string {
  if (!schema.has(typeName)) throw new Error(`Unknown DICE type ${typeName}.`);
  if (input.onlyFields !== undefined && typeof input.onlyFields !== "boolean") {
    throw new Error("onlyFields must be a boolean.");
  }
  const chosen = parse(typeName, chosenText(typeName, input, schema), schema);
  if (input.onlyFields === true) {
    if (!chosen.size) throw new Error("Pick at least one field when Only selected fields is on.");
    return print(chosen);
  }
  const selection = parse(typeName, defaults, schema);
  merge(selection, chosen, "");
  return print(selection);
}

/** Discover schema at execution only for new fields or wildcard selections. Known selections
 * keep the existing single-request behavior; schema metadata is never shared between connections.
 */
export async function selectFieldsForRequest(
  typeName: string,
  defaults: string,
  input: FieldsInput,
  ctx: HookContext,
): Promise<string> {
  let original: unknown;
  let selection: string | undefined;
  try {
    selection = selectFields(typeName, defaults, input);
  } catch (error) {
    if (!(error instanceof Error) || !/has no field/.test(error.message)) throw error;
    original = error;
  }
  const wildcard = Array.isArray(input.fields) &&
    input.fields.some((p) => typeof p === "string" && p.endsWith(".*"));
  if (selection !== undefined && !wildcard) return selection;
  let schema: Schema;
  try {
    schema = await liveSchema(ctx);
  } catch {
    if (original) throw original;
    ctx.log(
      "warn",
      "Live DICE field discovery is unavailable; expanding fields from the bundled schema.",
    );
    return selection!;
  }
  return selectFields(typeName, defaults, input, schema);
}

/** Field paths are loaded from DICE when the editor opens the picker. */
export function fieldParams(
  typeName: string,
  defaults: string,
  example: string,
): Param[] {
  const defaultNames = [...parse(typeName, defaults).keys()].map(humanize).join(", ");
  return [
    {
      key: "fields",
      label: "Fields to include",
      type: "multiselect",
      placeholder: "Choose fields…",
      options: { source: "resolveFields", searchable: true, cache: "session" },
      hint: `Leave empty for the default fields: ${defaultNames}. ` +
        "Loaded from DICE's schema; uses the bundled field list if discovery is unavailable.",
    },
    {
      key: "onlyFields",
      label: "Only selected fields",
      type: "boolean",
      default: false,
      hint:
        "Return exactly the fields selected above. When off, add your selection to the default fields.",
    },
    {
      key: "customFields",
      label: "Custom fields (GraphQL)",
      type: "code",
      ui: "code:graphql",
      advanced: true,
      placeholder: example,
      hint: `For fields that require arguments or deeper nesting, e.g. ${example}`,
    },
  ];
}

/**
 * DICE answers HTTP 500 for some valid selections (its resolver fails on the data, e.g.
 * `priceTier` or `address` on a returned ticket; verified 2026-12-04). When the caller chose
 * fields, say so instead of leaving a bare server error.
 */
export async function withFieldsHint<T>(input: FieldsInput, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (hasChosenFields(input) && error instanceof Error && /\(HTTP 500\)/.test(error.message)) {
      throw new Error(
        `${error.message} DICE could not serve the chosen fields for these records; remove ` +
          "fields until it succeeds (known: priceTier and address on a returned ticket).",
      );
    }
    throw error;
  }
}
